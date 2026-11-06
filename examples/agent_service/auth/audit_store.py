# -*- coding: utf-8 -*-
"""Redis-backed HTTP / operation audit log."""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from typing import Any

from pydantic import BaseModel, Field


def _utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class AuditRecord(BaseModel):
    """One audited API call / operation."""

    id: str = Field(default_factory=lambda: uuid.uuid4().hex)
    created_at: datetime = Field(default_factory=_utcnow)
    """操作时间"""

    operator_id: str | None = None
    """操作人 id；匿名请求为空。"""
    operator_name: str | None = None
    """操作人显示名 / 邮箱。"""

    operation_type: str
    """操作类型：read / create / update / delete / login / other。"""
    operation: str
    """具体操作，例如 ``DELETE /agent/{id}``。"""

    result: str
    """操作结果：success / failure。"""
    status_code: int = 0
    """HTTP 状态码。"""
    detail: str | None = None
    """失败原因或补充说明（截断）。"""

    method: str = ""
    path: str = ""
    query: str | None = None
    client_ip: str | None = None
    duration_ms: int | None = None


class AuditStore:
    """Append-only audit log in Redis (newest first)."""

    INDEX_KEY = "agentscope:audit:index"
    RECORD_KEY = "agentscope:audit:record:{id}"
    # Cap index size; oldest entries fall off via LTRIM.
    MAX_RECORDS = 500_000
    RECORD_TTL_SECONDS = 30 * 24 * 3600

    def __init__(self, auth_store: Any) -> None:
        # Reuse AuthStore's Redis connection settings / client.
        self._auth = auth_store

    async def _client(self) -> Any:
        return await self._auth._ensure_client()

    async def append(self, record: AuditRecord) -> None:
        client = await self._client()
        key = self.RECORD_KEY.format(id=record.id)
        payload = record.model_dump(mode="json")
        pipe = client.pipeline()
        pipe.set(key, json.dumps(payload, ensure_ascii=False))
        pipe.expire(key, self.RECORD_TTL_SECONDS)
        pipe.lpush(self.INDEX_KEY, record.id)
        pipe.ltrim(self.INDEX_KEY, 0, self.MAX_RECORDS - 1)
        await pipe.execute()

    async def list_records(
        self,
        *,
        offset: int = 0,
        limit: int = 50,
        operator_id: str | None = None,
        operation_type: str | None = None,
        result: str | None = None,
        path_prefix: str | None = None,
    ) -> tuple[list[AuditRecord], int]:
        client = await self._client()
        total = int(await client.llen(self.INDEX_KEY) or 0)
        if total == 0:
            return [], 0

        has_filter = bool(
            operator_id or operation_type or result or path_prefix
        )
        # Scan newest-first; with filters, finish the index to get an
        # accurate filtered total for pagination.
        collected: list[AuditRecord] = []
        matched = 0
        batch = 200
        cursor = 0
        while cursor < total:
            end = min(cursor + batch - 1, total - 1)
            ids = await client.lrange(self.INDEX_KEY, cursor, end)
            cursor = end + 1
            if not ids:
                break
            for rid in ids:
                raw = await client.get(self.RECORD_KEY.format(id=rid))
                if not raw:
                    continue
                try:
                    data = json.loads(raw)
                    rec = AuditRecord.model_validate(data)
                except Exception:
                    continue
                if operator_id and rec.operator_id != operator_id:
                    continue
                if operation_type and rec.operation_type != operation_type:
                    continue
                if result and rec.result != result:
                    continue
                if path_prefix and not (rec.path or "").startswith(path_prefix):
                    continue
                if matched >= offset and len(collected) < limit:
                    collected.append(rec)
                matched += 1
            if not has_filter and len(collected) >= limit:
                break

        return collected, matched if has_filter else total
