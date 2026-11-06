# -*- coding: utf-8 -*-
"""Admin API: query HTTP / operation audit logs."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from .audit_store import AuditRecord, AuditStore
from .deps import get_auth_store, require_admin
from .models import UserAccount
from .store import AuthStore

audit_router = APIRouter(prefix="/audit", tags=["audit"])


def get_audit_store(
    request: Request,
    auth_store: AuthStore = Depends(get_auth_store),
) -> AuditStore:
    existing = getattr(request.app.state, "audit_store", None)
    if isinstance(existing, AuditStore):
        return existing
    return AuditStore(auth_store)


class AuditListResponse(BaseModel):
    items: list[AuditRecord] = Field(default_factory=list)
    total: int = 0
    offset: int = 0
    limit: int = 50


@audit_router.get(
    "/logs",
    summary="List audit logs (admin)",
    response_model=AuditListResponse,
)
async def list_audit_logs(
    _admin: UserAccount = Depends(require_admin),
    store: AuditStore = Depends(get_audit_store),
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    operator_id: str | None = Query(None),
    operation_type: str | None = Query(None),
    result: str | None = Query(None),
    path_prefix: str | None = Query(None),
) -> AuditListResponse:
    items, total = await store.list_records(
        offset=offset,
        limit=limit,
        operator_id=operator_id or None,
        operation_type=operation_type or None,
        result=result or None,
        path_prefix=path_prefix or None,
    )
    return AuditListResponse(
        items=items,
        total=total,
        offset=offset,
        limit=limit,
    )
