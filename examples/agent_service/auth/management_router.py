# -*- coding: utf-8 -*-
"""Session / agent management: tree view, soft-delete, restore, retention."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field

from agentscope.app.deps import (
    get_current_user_id,
    get_resource_access_service,
    get_session_service,
    get_storage,
)
from agentscope.app._service import ResourceAccessService, SessionService
from agentscope.app.access import ResourceKind
from agentscope.app.storage import StorageBase

from .audit_store import AuditRecord, AuditStore
from .deps import get_auth_store, get_current_account, require_admin
from .models import UserAccount
from .store import AuthStore
from .trash_service import TrashService

management_router = APIRouter(prefix="/management", tags=["management"])


def get_trash_service(
    request: Request,
    storage: StorageBase = Depends(get_storage),
    session_service: SessionService = Depends(get_session_service),
    auth_store: AuthStore = Depends(get_auth_store),
) -> TrashService:
    existing = getattr(request.app.state, "trash_service", None)
    if isinstance(existing, TrashService):
        return existing
    return TrashService(storage, session_service, auth_store)


class RetentionSettings(BaseModel):
    retention_days: int = Field(ge=1, le=365)


class UpdateRetentionRequest(BaseModel):
    retention_days: int = Field(ge=1, le=365)


class AgentUserView(BaseModel):
    user_id: str
    display_name: str
    session_count: int
    is_owner: bool


class SoftDeleteAgentResponse(BaseModel):
    deleted: bool
    users: list[AgentUserView] = Field(default_factory=list)


@management_router.get("/tree", summary="Own agents with sessions")
async def get_owned_tree(
    user_id: str = Depends(get_current_user_id),
    trash: TrashService = Depends(get_trash_service),
) -> dict:
    """Return the caller's active agents, each with nested sessions."""
    await trash.purge_expired(user_id)
    tree = await trash.list_owned_tree(user_id)
    return {
        "agents": [
            {
                "id": item["agent"].id,
                "name": item["agent"].data.name,
                "created_at": item["agent"].created_at.isoformat(),
                "sessions": [
                    {
                        "id": s.id,
                        "name": s.config.name or s.id,
                        "created_at": s.created_at.isoformat(),
                        "origin": getattr(s.origin, "type", "user"),
                    }
                    for s in item["sessions"]
                ],
            }
            for item in tree
        ],
    }


@management_router.get("/trash", summary="Soft-deleted agents and sessions")
async def get_trash(
    user_id: str = Depends(get_current_user_id),
    trash: TrashService = Depends(get_trash_service),
) -> dict:
    await trash.purge_expired(user_id)
    return await trash.list_trash(user_id)


@management_router.get(
    "/settings/retention",
    response_model=RetentionSettings,
    summary="Get soft-delete retention days",
)
async def get_retention(
    trash: TrashService = Depends(get_trash_service),
    _: UserAccount = Depends(get_current_account),
) -> RetentionSettings:
    return RetentionSettings(retention_days=await trash.get_retention_days())


@management_router.put(
    "/settings/retention",
    response_model=RetentionSettings,
    summary="Update soft-delete retention days (admin)",
)
async def update_retention(
    body: UpdateRetentionRequest,
    trash: TrashService = Depends(get_trash_service),
    _: UserAccount = Depends(require_admin),
) -> RetentionSettings:
    days = await trash.set_retention_days(body.retention_days)
    return RetentionSettings(retention_days=days)


@management_router.get(
    "/agents/{agent_id}/users",
    response_model=list[AgentUserView],
    summary="Users who have sessions on this agent",
)
async def list_agent_users(
    agent_id: str,
    user_id: str = Depends(get_current_user_id),
    access: ResourceAccessService = Depends(get_resource_access_service),
    trash: TrashService = Depends(get_trash_service),
) -> list[AgentUserView]:
    owner_id, _ = await access.resolve_for_edit(
        user_id,
        ResourceKind.AGENT,
        agent_id,
    )
    users = await trash.list_agent_users(owner_id, agent_id)
    return [AgentUserView.model_validate(u) for u in users]


@management_router.post(
    "/agents/{agent_id}/soft-delete",
    response_model=SoftDeleteAgentResponse,
    summary="Soft-delete an agent (cascades sessions)",
)
async def soft_delete_agent(
    agent_id: str,
    user_id: str = Depends(get_current_user_id),
    access: ResourceAccessService = Depends(get_resource_access_service),
    trash: TrashService = Depends(get_trash_service),
) -> SoftDeleteAgentResponse:
    owner_id, _ = await access.resolve_for_edit(
        user_id,
        ResourceKind.AGENT,
        agent_id,
    )
    users = await trash.list_agent_users(owner_id, agent_id)
    deleted = await trash.soft_delete_agent(owner_id, agent_id)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Agent '{agent_id}' not found or already deleted.",
        )
    return SoftDeleteAgentResponse(
        deleted=True,
        users=[AgentUserView.model_validate(u) for u in users],
    )


@management_router.post(
    "/agents/{agent_id}/restore",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Restore a soft-deleted agent and its sessions",
)
async def restore_agent(
    agent_id: str,
    user_id: str = Depends(get_current_user_id),
    trash: TrashService = Depends(get_trash_service),
) -> None:
    ok = await trash.restore_agent(user_id, agent_id)
    if not ok:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Agent '{agent_id}' not found in trash.",
        )


@management_router.post(
    "/sessions/{session_id}/soft-delete",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Soft-delete a session",
)
async def soft_delete_session(
    session_id: str,
    agent_id: str,
    user_id: str = Depends(get_current_user_id),
    trash: TrashService = Depends(get_trash_service),
) -> None:
    ok = await trash.soft_delete_session(user_id, agent_id, session_id)
    if not ok:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Session '{session_id}' not found or already deleted.",
        )


@management_router.post(
    "/sessions/{session_id}/restore",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Restore a soft-deleted session",
)
async def restore_session(
    session_id: str,
    agent_id: str,
    user_id: str = Depends(get_current_user_id),
    trash: TrashService = Depends(get_trash_service),
) -> None:
    ok = await trash.restore_session(user_id, agent_id, session_id)
    if not ok:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=(
                f"Session '{session_id}' not found in trash, "
                "or its agent is still deleted."
            ),
        )


@management_router.post(
    "/purge",
    summary="Physically purge expired trash for the caller",
)
async def purge_trash(
    user_id: str = Depends(get_current_user_id),
    trash: TrashService = Depends(get_trash_service),
) -> dict:
    return await trash.purge_expired(user_id)


class AuditListResponse(BaseModel):
    items: list[AuditRecord] = Field(default_factory=list)
    total: int = 0
    offset: int = 0
    limit: int = 50


@management_router.get(
    "/audit/logs",
    summary="List audit logs (admin)",
    response_model=AuditListResponse,
)
async def list_audit_logs(
    request: Request,
    _admin: UserAccount = Depends(require_admin),
    auth_store: AuthStore = Depends(get_auth_store),
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    operator_id: str | None = Query(None),
    operation_type: str | None = Query(None),
    result: str | None = Query(None),
    path_prefix: str | None = Query(None),
) -> AuditListResponse:
    """Same payload as ``GET /audit/logs``; kept under /management for discoverability."""
    existing = getattr(request.app.state, "audit_store", None)
    store = (
        existing
        if isinstance(existing, AuditStore)
        else AuditStore(auth_store)
    )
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
