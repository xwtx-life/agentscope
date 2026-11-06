# -*- coding: utf-8 -*-
"""Soft-delete / restore / purge for agents and sessions.

Active lists hide ``deleted_at`` rows. Soft-delete cancels in-flight
runs but keeps records so they can be restored within the retention
window. Physical purge calls the normal hard-delete cascades.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from agentscope.app._service._session import SessionService
from agentscope.app.storage import AgentRecord, SessionRecord, StorageBase

from .store import AuthStore

DEFAULT_RETENTION_DAYS = 7


def _utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _as_naive(dt: datetime) -> datetime:
    if dt.tzinfo is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


class TrashService:
    """Owner-scoped soft-delete lifecycle for agents and sessions."""

    def __init__(
        self,
        storage: StorageBase,
        session_service: SessionService,
        auth_store: AuthStore,
    ) -> None:
        self._storage = storage
        self._sessions = session_service
        self._auth = auth_store

    # ------------------------------------------------------------------
    # Retention policy
    # ------------------------------------------------------------------

    async def get_retention_days(self) -> int:
        settings = await self._auth.get_trash_settings()
        days = int(settings.get("retention_days", DEFAULT_RETENTION_DAYS))
        return max(1, min(days, 365))

    async def set_retention_days(self, days: int) -> int:
        days = max(1, min(int(days), 365))
        await self._auth.set_trash_settings(retention_days=days)
        return days

    def purge_at(self, deleted_at: datetime, retention_days: int) -> datetime:
        return _as_naive(deleted_at) + timedelta(days=retention_days)

    # ------------------------------------------------------------------
    # Listing helpers
    # ------------------------------------------------------------------

    async def _list_agents_raw(self, user_id: str) -> list[AgentRecord]:
        raw = getattr(self._storage, "list_agents_raw", None)
        if callable(raw):
            return await raw(user_id)
        # Fallback: active-only storage cannot surface trash.
        return await self._storage.list_agents(user_id)

    async def _list_sessions_raw(
        self,
        user_id: str,
        agent_id: str,
    ) -> list[SessionRecord]:
        raw = getattr(self._storage, "list_sessions_raw", None)
        if callable(raw):
            return await raw(user_id, agent_id)
        return await self._storage.list_sessions(user_id, agent_id)

    async def _put_session(self, user_id: str, record: SessionRecord) -> None:
        put = getattr(self._storage, "put_session_record", None)
        if not callable(put):
            raise RuntimeError("Storage does not support soft-delete writes.")
        await put(user_id, record)

    async def list_owned_tree(self, user_id: str) -> list[dict[str, Any]]:
        """Active agents owned by ``user_id``, each with active sessions."""
        agents = await self._storage.list_agents(user_id)
        tree: list[dict[str, Any]] = []
        for agent in agents:
            sessions = await self._storage.list_sessions(user_id, agent.id)
            tree.append(
                {
                    "agent": agent,
                    "sessions": sessions,
                },
            )
        return tree

    async def list_trash(self, user_id: str) -> dict[str, Any]:
        """Soft-deleted agents/sessions owned by ``user_id``."""
        retention = await self.get_retention_days()
        agents_out: list[dict[str, Any]] = []
        sessions_out: list[dict[str, Any]] = []

        for agent in await self._list_agents_raw(user_id):
            if agent.deleted_at is None:
                # Orphan soft-deleted sessions under an active agent.
                for session in await self._list_sessions_raw(user_id, agent.id):
                    if session.deleted_at is None:
                        continue
                    sessions_out.append(
                        self._session_trash_item(
                            session,
                            agent_name=agent.data.name,
                            retention=retention,
                        ),
                    )
                continue
            agents_out.append(
                {
                    "id": agent.id,
                    "name": agent.data.name,
                    "deleted_at": agent.deleted_at.isoformat(),
                    "purge_at": self.purge_at(
                        agent.deleted_at,
                        retention,
                    ).isoformat(),
                    "session_count": sum(
                        1
                        for s in await self._list_sessions_raw(user_id, agent.id)
                        if s.deleted_at is not None
                    ),
                },
            )
            # Sessions under a trashed agent are restored with the agent;
            # they are not listed again as standalone trash rows.

        return {
            "retention_days": retention,
            "agents": agents_out,
            "sessions": sessions_out,
        }

    def _session_trash_item(
        self,
        session: SessionRecord,
        *,
        agent_name: str,
        retention: int,
    ) -> dict[str, Any]:
        assert session.deleted_at is not None
        return {
            "id": session.id,
            "agent_id": session.agent_id,
            "agent_name": agent_name,
            "name": session.config.name or session.id,
            "deleted_at": session.deleted_at.isoformat(),
            "purge_at": self.purge_at(session.deleted_at, retention).isoformat(),
        }

    # ------------------------------------------------------------------
    # Who is using an agent
    # ------------------------------------------------------------------

    async def list_agent_users(
        self,
        owner_id: str,
        agent_id: str,
    ) -> list[dict[str, Any]]:
        """Users who currently have active sessions on ``agent_id``."""
        agent = await self._storage.get_agent(owner_id, agent_id)
        if agent is None or agent.deleted_at is not None:
            return []

        users: list[dict[str, Any]] = []
        for account in await self._auth.list_users():
            sessions = await self._storage.list_sessions(account.id, agent_id)
            if not sessions:
                continue
            label = (
                (account.display_name or "").strip()
                or (account.email or account.username or "").strip()
                or account.id
            )
            users.append(
                {
                    "user_id": account.id,
                    "display_name": label,
                    "session_count": len(sessions),
                    "is_owner": account.id == owner_id,
                },
            )
        users.sort(key=lambda u: (not u["is_owner"], u["display_name"]))
        return users

    # ------------------------------------------------------------------
    # Soft delete / restore
    # ------------------------------------------------------------------

    async def soft_delete_session(
        self,
        user_id: str,
        agent_id: str,
        session_id: str,
    ) -> bool:
        record = await self._storage.get_session(user_id, agent_id, session_id)
        if record is None or record.deleted_at is not None:
            return False
        await self._sessions.cancel_session_run(session_id)
        record.deleted_at = _utcnow()
        await self._put_session(user_id, record)
        return True

    async def restore_session(
        self,
        user_id: str,
        agent_id: str,
        session_id: str,
    ) -> bool:
        sessions = await self._list_sessions_raw(user_id, agent_id)
        record = next((s for s in sessions if s.id == session_id), None)
        if record is None or record.deleted_at is None:
            return False
        # Cannot restore a session whose agent is still in the trash.
        agent = await self._storage.get_agent(user_id, agent_id)
        if agent is not None and agent.deleted_at is not None:
            return False
        # Agent may be owned by someone else (shared) — allow restore of
        # own session as long as the agent itself is active.
        if agent is None:
            # Cross-owner agent: resolve via raw get on each owner is heavy;
            # accept restore if any non-deleted agent with this id exists.
            found_active = False
            for account in await self._auth.list_users():
                other = await self._storage.get_agent(account.id, agent_id)
                if other is not None and other.deleted_at is None:
                    found_active = True
                    break
            if not found_active:
                return False
        record.deleted_at = None
        await self._put_session(user_id, record)
        return True

    async def soft_delete_agent(self, user_id: str, agent_id: str) -> bool:
        agent = await self._storage.get_agent(user_id, agent_id)
        if agent is None or agent.deleted_at is not None:
            return False

        # Cascade: soft-delete every active session on this agent for
        # every user (owner + borrowers of the shared agent).
        for account in await self._auth.list_users():
            for session in await self._storage.list_sessions(
                account.id,
                agent_id,
            ):
                await self.soft_delete_session(
                    account.id,
                    agent_id,
                    session.id,
                )

        agent.deleted_at = _utcnow()
        agent.updated_at = _utcnow()
        await self._storage.upsert_agent(user_id, agent)
        return True

    async def restore_agent(self, user_id: str, agent_id: str) -> bool:
        agents = await self._list_agents_raw(user_id)
        agent = next((a for a in agents if a.id == agent_id), None)
        if agent is None or agent.deleted_at is None:
            return False
        agent.deleted_at = None
        agent.updated_at = _utcnow()
        await self._storage.upsert_agent(user_id, agent)

        # Restore cascaded sessions for every user.
        for account in await self._auth.list_users():
            for session in await self._list_sessions_raw(account.id, agent_id):
                if session.deleted_at is None:
                    continue
                session.deleted_at = None
                await self._put_session(account.id, session)
        return True

    # ------------------------------------------------------------------
    # Physical purge
    # ------------------------------------------------------------------

    async def purge_expired(self, user_id: str) -> dict[str, int]:
        """Hard-delete soft-deleted items past the retention window."""
        retention = await self.get_retention_days()
        now = _utcnow()
        purged_agents = 0
        purged_sessions = 0

        for agent in await self._list_agents_raw(user_id):
            if agent.deleted_at is not None:
                if self.purge_at(agent.deleted_at, retention) <= now:
                    # Hard cascade for this owner; also purge other users'
                    # soft-deleted sessions on this agent first.
                    for account in await self._auth.list_users():
                        for session in await self._list_sessions_raw(
                            account.id,
                            agent.id,
                        ):
                            if session.deleted_at is None:
                                continue
                            await self._sessions.delete_session(
                                account.id,
                                agent.id,
                                session.id,
                            )
                            purged_sessions += 1
                    await self._sessions.delete_agent(user_id, agent.id)
                    purged_agents += 1
                continue

            # Active agent: purge orphan soft-deleted sessions only.
            for session in await self._list_sessions_raw(user_id, agent.id):
                if session.deleted_at is None:
                    continue
                if self.purge_at(session.deleted_at, retention) <= now:
                    await self._sessions.delete_session(
                        user_id,
                        agent.id,
                        session.id,
                    )
                    purged_sessions += 1

        return {
            "purged_agents": purged_agents,
            "purged_sessions": purged_sessions,
            "retention_days": retention,
        }
