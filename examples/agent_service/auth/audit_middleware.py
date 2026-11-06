# -*- coding: utf-8 -*-
"""ASGI middleware: record every API call into the audit store."""

from __future__ import annotations

import logging
import time
from typing import Any, Callable

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

from .audit_store import AuditRecord, AuditStore
from .jwt_utils import decode_access_token

logger = logging.getLogger(__name__)

_SKIP_PREFIXES = (
    "/health",
    "/docs",
    "/redoc",
    "/openapi.json",
    "/nginx-health",
    "/favicon",
)

_METHOD_TYPE = {
    "GET": "read",
    "HEAD": "read",
    "OPTIONS": "read",
    "POST": "create",
    "PUT": "update",
    "PATCH": "update",
    "DELETE": "delete",
}


def _operation_type(method: str, path: str) -> str:
    if path.startswith("/auth/login") or path.endswith("/login"):
        return "login"
    if path.startswith("/auth/register") or path.endswith("/register"):
        return "create"
    if path.startswith("/auth/logout") or path.endswith("/logout"):
        return "other"
    # Soft-delete / restore paths are still POST but semantically delete/update.
    if "/soft-delete" in path:
        return "delete"
    if "/restore" in path:
        return "update"
    return _METHOD_TYPE.get(method.upper(), "other")


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip() or None
    if request.client:
        return request.client.host
    return None


def _operator_from_request(request: Request) -> tuple[str | None, str | None]:
    auth = request.headers.get("authorization") or ""
    if not auth.lower().startswith("bearer "):
        return None, None
    token = auth[7:].strip()
    if not token:
        return None, None
    try:
        payload = decode_access_token(token)
    except Exception:
        return None, None
    user_id = payload.get("sub")
    if not isinstance(user_id, str) or not user_id:
        return None, None
    name = payload.get("username") or payload.get("email") or user_id
    return user_id, str(name) if name else user_id


class AuditMiddleware(BaseHTTPMiddleware):
    """Log method/path/user/result/time for every non-health request."""

    def __init__(
        self,
        app: Any,
        audit_store_factory: Callable[[], AuditStore],
    ) -> None:
        super().__init__(app)
        self._store_factory = audit_store_factory

    async def dispatch(
        self,
        request: Request,
        call_next: Callable,
    ) -> Response:
        path = request.url.path
        if any(path.startswith(p) for p in _SKIP_PREFIXES):
            return await call_next(request)
        if request.method.upper() == "OPTIONS":
            return await call_next(request)

        started = time.perf_counter()
        operator_id, operator_name = _operator_from_request(request)
        status_code = 500
        detail: str | None = None
        try:
            response: Response = await call_next(request)
            status_code = response.status_code
            return response
        except Exception as exc:
            detail = str(exc)[:500]
            raise
        finally:
            duration_ms = int((time.perf_counter() - started) * 1000)
            result = "success" if 200 <= status_code < 400 else "failure"
            method = request.method.upper()
            query = request.url.query or None
            operation = f"{method} {path}"
            record = AuditRecord(
                operator_id=operator_id,
                operator_name=operator_name,
                operation_type=_operation_type(method, path),
                operation=operation,
                result=result,
                status_code=status_code,
                detail=detail,
                method=method,
                path=path,
                query=query,
                client_ip=_client_ip(request),
                duration_ms=duration_ms,
            )
            try:
                store = self._store_factory()
                await store.append(record)
            except Exception:
                logger.exception("Failed to write audit log for %s", operation)
