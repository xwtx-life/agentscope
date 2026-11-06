# -*- coding: utf-8 -*-
"""Present a local file to the user for download in the chat UI."""
from __future__ import annotations

import base64
import mimetypes
import os
from typing import Any, List

from .._base import ToolBase, ToolMiddlewareBase
from .._response import ToolChunk
from ...message import DataBlock, TextBlock, Base64Source, ToolResultState
from ...permission import (
    PermissionBehavior,
    PermissionContext,
    PermissionDecision,
)
from ._backend import BackendBase

# Keep base64 payloads out of the message bus for huge files; the UI can
# still download via the workspace path on the tool card.
_MAX_INLINE_BYTES = 16 * 1024 * 1024

# ``mimetypes.guess_type`` often returns None for common text/office
# extensions (especially on minimal Linux images), which becomes
# ``application/octet-stream`` and the UI falls back to a ``.bin`` label.
_EXTRA_MIME_TYPES: dict[str, str] = {
    ".7z": "application/x-7z-compressed",
    ".bat": "application/x-bat",
    ".c": "text/x-c",
    ".cfg": "text/plain",
    ".conf": "text/plain",
    ".cpp": "text/x-c++",
    ".cs": "text/x-csharp",
    ".css": "text/css",
    ".csv": "text/csv",
    ".doc": "application/msword",
    ".docx": (
        "application/vnd.openxmlformats-officedocument"
        ".wordprocessingml.document"
    ),
    ".go": "text/x-go",
    ".gz": "application/gzip",
    ".h": "text/x-c",
    ".htm": "text/html",
    ".html": "text/html",
    ".ini": "text/plain",
    ".java": "text/x-java-source",
    ".js": "text/javascript",
    ".json": "application/json",
    ".jsonl": "application/x-ndjson",
    ".jsx": "text/jsx",
    ".log": "text/plain",
    ".md": "text/markdown",
    ".markdown": "text/markdown",
    ".mp3": "audio/mpeg",
    ".mp4": "video/mp4",
    ".pdf": "application/pdf",
    ".ppt": "application/vnd.ms-powerpoint",
    ".pptx": (
        "application/vnd.openxmlformats-officedocument"
        ".presentationml.presentation"
    ),
    ".ps1": "application/x-powershell",
    ".py": "text/x-python",
    ".rar": "application/vnd.rar",
    ".rs": "text/x-rust",
    ".rtf": "application/rtf",
    ".sh": "application/x-sh",
    ".sql": "application/sql",
    ".svg": "image/svg+xml",
    ".tar": "application/x-tar",
    ".toml": "application/toml",
    ".ts": "text/typescript",
    ".tsv": "text/tab-separated-values",
    ".tsx": "text/tsx",
    ".txt": "text/plain",
    ".wav": "audio/wav",
    ".webm": "video/webm",
    ".webp": "image/webp",
    ".xls": "application/vnd.ms-excel",
    ".xlsx": (
        "application/vnd.openxmlformats-officedocument"
        ".spreadsheetml.sheet"
    ),
    ".xml": "application/xml",
    ".yaml": "application/yaml",
    ".yml": "application/yaml",
    ".zip": "application/zip",
}


def _guess_media_type(filename: str) -> str:
    """Resolve a MIME type from ``filename``, preferring known extras."""
    ext = os.path.splitext(filename)[1].lower()
    if ext in _EXTRA_MIME_TYPES:
        return _EXTRA_MIME_TYPES[ext]
    return mimetypes.guess_type(filename)[0] or "application/octet-stream"


class PresentFile(ToolBase):
    """Hand a workspace / host file to the end user as a downloadable
    attachment in the web chat UI.

    Agents must call this when the user asks to receive, download, or be
    sent a file. ``Read`` only loads content for the model; it does not
    give the user a download button.
    """

    name: str = "PresentFile"

    description: str = """\
Present a file from the local filesystem to the USER for download in the chat UI.

IMPORTANT: This is the ONLY way to send / share / give a local file to the
user so they can download it. If the user asks for a file, you MUST call
PresentFile. Never claim you have no download tool.

## When to use
- The user asks you to send, share, give, export, or download a file
- You created or found a file the user should save to their computer
- After Write / Bash produces an output file the user needs

## When NOT to use
- You only need to inspect file contents yourself → use Read
- The path is a directory

## Behavior
- file_path must be an absolute path
- The file appears as a chat attachment under the assistant reply
  (same place as user-uploaded attachments) — NOT inside the tool card
- Tell the user to download the attachment below the message
"""

    input_schema: dict[str, Any] = {
        "type": "object",
        "properties": {
            "file_path": {
                "type": "string",
                "description": (
                    "Absolute path of the file to present to the user "
                    "for download"
                ),
            },
        },
        "required": ["file_path"],
    }

    is_mcp: bool = False
    is_read_only: bool = True
    is_concurrency_safe: bool = True
    is_external_tool: bool = False
    is_state_injected: bool = False

    def __init__(
        self,
        middlewares: List[ToolMiddlewareBase] | None = None,
        backend: BackendBase | None = None,
        max_inline_bytes: int = _MAX_INLINE_BYTES,
    ) -> None:
        """Initialize the present-file tool.

        Args:
            middlewares (`List[ToolMiddlewareBase] | None`, optional):
                Tool middlewares wrapping the tool execution.
            backend (`BackendBase | None`, optional):
                Filesystem backend. Defaults to :class:`LocalBackend`.
            max_inline_bytes (`int`, defaults to 16 MiB):
                Files at or below this size are also attached as an
                inline ``DataBlock`` so the attachment chip appears even
                without a path-based download.
        """
        from ._backend import LocalBackend

        super().__init__(middlewares=middlewares)
        self._backend = backend or LocalBackend()
        self._max_inline_bytes = max_inline_bytes

    async def check_permissions(
        self,
        tool_input: dict[str, Any],
        context: PermissionContext,
    ) -> PermissionDecision:
        """Presenting a file is read-only and always allowed."""
        _ = tool_input, context
        return PermissionDecision(
            behavior=PermissionBehavior.ALLOW,
            message="Allowed",
        )

    async def call(  # type: ignore[override]
        self,
        file_path: str,
    ) -> ToolChunk:
        """Load ``file_path`` and return a user-downloadable attachment."""
        if not self._backend.isabs(file_path):
            return ToolChunk(
                content=[
                    TextBlock(
                        text=(
                            "Error: file_path must be an absolute path, "
                            f"got: {file_path}"
                        ),
                    ),
                ],
                state=ToolResultState.ERROR,
                is_last=True,
            )

        if not await self._backend.file_exists(file_path):
            return ToolChunk(
                content=[
                    TextBlock(text=f"Error: File does not exist: {file_path}"),
                ],
                state=ToolResultState.ERROR,
                is_last=True,
            )

        if await self._backend.is_dir(file_path):
            return ToolChunk(
                content=[
                    TextBlock(
                        text=(
                            "Error: Path is a directory, not a file: "
                            f"{file_path}"
                        ),
                    ),
                ],
                state=ToolResultState.ERROR,
                is_last=True,
            )

        basename = self._backend.basename(file_path) or "download"
        media_type = _guess_media_type(basename)

        try:
            raw = await self._backend.read_file(file_path)
        except Exception as exc:  # pylint: disable=broad-exception-caught
            return ToolChunk(
                content=[
                    TextBlock(text=f"Error reading file: {exc}"),
                ],
                state=ToolResultState.ERROR,
                is_last=True,
            )

        size = len(raw)
        # DataBlocks are promoted out of the tool card onto the assistant
        # message as chat attachments (see Agent._execute_tool_call).
        content: list = []
        metadata: dict[str, Any] = {
            "file_path": file_path,
            "file_name": basename,
            "size_bytes": size,
            "media_type": media_type,
        }

        if size <= self._max_inline_bytes:
            content.append(
                TextBlock(
                    text=(
                        f"Attached {basename} ({size} bytes) for the user. "
                        "It appears as a downloadable chat attachment below "
                        "the reply — not inside this tool result."
                    ),
                ),
            )
            content.append(
                DataBlock(
                    source=Base64Source(
                        data=base64.b64encode(raw).decode("ascii"),
                        media_type=media_type,
                    ),
                    name=basename,
                ),
            )
            metadata["present_as_attachment"] = True
        else:
            content.append(
                TextBlock(
                    text=(
                        f"Error: {basename} is {size} bytes, larger than the "
                        f"{self._max_inline_bytes // (1024 * 1024)} MiB "
                        "attachment limit. Produce a smaller file or split it."
                    ),
                ),
            )
            return ToolChunk(
                content=content,
                state=ToolResultState.ERROR,
                is_last=True,
                metadata=metadata,
            )

        return ToolChunk(
            content=content,
            state=ToolResultState.SUCCESS,
            is_last=True,
            metadata=metadata,
        )
