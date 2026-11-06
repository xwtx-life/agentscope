# -*- coding: utf-8 -*-
"""Custom chat / embedding model ids attached to a credential."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status

from agentscope.app.access import ResourceKind
from agentscope.app.deps import (
    get_current_user_id,
    get_resource_access_service,
)
from agentscope.app._service import ResourceAccessService

from .deps import get_auth_store, get_current_account
from .models import (
    CustomModelCard,
    CustomModelCreate,
    CustomModelPublic,
    UserAccount,
)
from .store import AuthStore

custom_models_router = APIRouter(
    prefix="/custom-models",
    tags=["custom-models"],
)

_EMBEDDING_OUTPUT = "application/x-embedding"


def _normalize_card(body: CustomModelCreate) -> CustomModelCard:
    """Build a stored card; embedding requires ``dimensions``."""
    kind = body.kind or "chat"
    name = body.name.strip()
    label = (body.label or body.name).strip()
    if kind == "embedding":
        if body.dimensions is None or body.dimensions <= 0:
            raise ValueError("dimensions is required for embedding models")
        return CustomModelCard(
            name=name,
            label=label,
            kind="embedding",
            context_size=body.context_size,
            output_size=body.output_size,
            dimensions=body.dimensions,
            input_types=["text/plain"],
            output_types=[_EMBEDDING_OUTPUT],
            parameters=dict(body.parameters or {}),
            extra_body=body.extra_body,
        )
    return CustomModelCard(
        name=name,
        label=label,
        kind="chat",
        context_size=body.context_size,
        output_size=body.output_size,
        dimensions=None,
        input_types=["text/plain"],
        output_types=["text/plain"],
        parameters=dict(body.parameters or {}),
        extra_body=body.extra_body,
    )


def _to_public(card: CustomModelCard) -> CustomModelPublic:
    kind = getattr(card, "kind", None) or "chat"
    if kind == "embedding":
        dims = card.dimensions
        if dims is None or dims <= 0:
            dims = 1536
        return CustomModelPublic(
            type="embedding_model",
            name=card.name,
            label=card.label or card.name,
            kind="embedding",
            input_types=card.input_types or ["text/plain"],
            output_types=[_EMBEDDING_OUTPUT],
            context_size=card.context_size,
            output_size=None,
            dimensions=dims,
            supported_dimensions=None,
            parameters=dict(card.parameters or {}),
            parameters_overrides=dict(card.parameters or {}),
            extra_body=card.extra_body,
        )
    return CustomModelPublic(
        type="chat_model",
        name=card.name,
        label=card.label or card.name,
        kind="chat",
        input_types=card.input_types or ["text/plain"],
        output_types=card.output_types or ["text/plain"],
        context_size=card.context_size,
        output_size=card.output_size,
        dimensions=None,
        supported_dimensions=None,
        parameters=dict(card.parameters or {}),
        parameters_overrides=dict(card.parameters or {}),
        extra_body=card.extra_body,
    )


async def _require_visible_credential(
    access: ResourceAccessService,
    user_id: str,
    credential_id: str,
) -> None:
    """404 when the credential is neither owned nor shared to the viewer."""
    await access.get_resource(user_id, ResourceKind.CREDENTIAL, credential_id)


async def _require_owned_credential(
    access: ResourceAccessService,
    user_id: str,
    credential_id: str,
) -> None:
    """403/404 unless the viewer owns the credential (can edit)."""
    view = await access.get_resource(
        user_id,
        ResourceKind.CREDENTIAL,
        credential_id,
    )
    if not view.editable:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the credential owner can manage custom models.",
        )


@custom_models_router.get(
    "/{credential_id}",
    response_model=list[CustomModelPublic],
    summary="List custom models for a credential",
)
async def list_custom_models(
    credential_id: str,
    user_id: str = Depends(get_current_user_id),
    access: ResourceAccessService = Depends(get_resource_access_service),
    store: AuthStore = Depends(get_auth_store),
) -> list[CustomModelPublic]:
    """Return user-defined chat and embedding model ids under this credential."""
    await _require_visible_credential(access, user_id, credential_id)
    cards = await store.list_custom_models(credential_id)
    return [_to_public(c) for c in cards]


@custom_models_router.post(
    "/{credential_id}",
    response_model=CustomModelPublic,
    status_code=status.HTTP_201_CREATED,
    summary="Add a custom model under a credential",
)
async def add_custom_model(
    credential_id: str,
    body: CustomModelCreate,
    user_id: str = Depends(get_current_user_id),
    access: ResourceAccessService = Depends(get_resource_access_service),
    store: AuthStore = Depends(get_auth_store),
    _: UserAccount = Depends(get_current_account),
) -> CustomModelPublic:
    """Register a SiliconFlow / NewAPI chat or embedding model id."""
    await _require_owned_credential(access, user_id, credential_id)
    try:
        card = await store.add_custom_model(
            credential_id,
            _normalize_card(body),
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    return _to_public(card)


@custom_models_router.patch(
    "/{credential_id}/{model_name:path}",
    response_model=CustomModelPublic,
    summary="Update a custom model",
)
async def update_custom_model(
    credential_id: str,
    model_name: str,
    body: CustomModelCreate,
    user_id: str = Depends(get_current_user_id),
    access: ResourceAccessService = Depends(get_resource_access_service),
    store: AuthStore = Depends(get_auth_store),
    _: UserAccount = Depends(get_current_account),
) -> CustomModelPublic:
    """Update label, sizes, dimensions, parameters, or rename a custom model."""
    await _require_owned_credential(access, user_id, credential_id)
    try:
        card = await store.update_custom_model(
            credential_id,
            model_name,
            _normalize_card(body),
        )
    except ValueError as exc:
        message = str(exc)
        code = (
            status.HTTP_404_NOT_FOUND
            if "not found" in message
            else status.HTTP_400_BAD_REQUEST
        )
        raise HTTPException(status_code=code, detail=message) from exc
    return _to_public(card)


@custom_models_router.delete(
    "/{credential_id}/{model_name:path}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove a custom model",
)
async def delete_custom_model(
    credential_id: str,
    model_name: str,
    user_id: str = Depends(get_current_user_id),
    access: ResourceAccessService = Depends(get_resource_access_service),
    store: AuthStore = Depends(get_auth_store),
    _: UserAccount = Depends(get_current_account),
) -> None:
    """Delete one custom model id from the credential."""
    await _require_owned_credential(access, user_id, credential_id)
    deleted = await store.delete_custom_model(credential_id, model_name)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Custom model not found.",
        )
