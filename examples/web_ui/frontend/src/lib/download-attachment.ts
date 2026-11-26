import type { DataBlock } from '@agentscope-ai/agentscope/message';
import * as mime from 'mime-types';

import { forceLogout, getAccessToken, getBaseUrl } from '@/api/client';

/** File extension from a path/name, without the dot. */
export function extensionFromName(name: string | null | undefined): string | null {
	const base = name?.trim().replace(/\\/g, '/').split('/').pop();
	if (!base) return null;
	const dot = base.lastIndexOf('.');
	if (dot <= 0 || dot === base.length - 1) return null;
	return base.slice(dot + 1).toLowerCase();
}

/**
 * Display / download extension for a DataBlock.
 * Prefer the real filename; only fall back to MIME (``octet-stream`` → bin).
 */
export function attachmentExtension(block: DataBlock): string {
	const fromName = extensionFromName(block.name);
	if (fromName) return fromName;
	const fromMime = mime.extension(block.source.media_type);
	if (fromMime && fromMime !== 'bin') return fromMime;
	return 'bin';
}

/** Guess a download filename from the block or media type. */
export function attachmentFileName(block: DataBlock): string {
	const name = block.name?.trim();
	if (name) {
		if (extensionFromName(name)) return name;
		const ext = mime.extension(block.source.media_type);
		if (ext && ext !== 'bin') return `${name}.${ext}`;
		return name;
	}
	return `attachment.${attachmentExtension(block)}`;
}

/** Trigger a browser download for an object URL or remote URL. */
export function triggerBrowserDownload(href: string, fileName: string): void {
	const a = document.createElement('a');
	a.href = href;
	a.download = fileName;
	a.rel = 'noopener';
	a.style.display = 'none';
	document.body.appendChild(a);
	a.click();
	a.remove();
}

/** Decode a base64 DataBlock into a Blob. */
export function dataBlockToBlob(block: DataBlock): Blob {
	if (block.source.type !== 'base64') {
		throw new Error('Expected a base64 data block');
	}
	const binary = atob(block.source.data);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i += 1) {
		bytes[i] = binary.charCodeAt(i);
	}
	return new Blob([bytes], { type: block.source.media_type || 'application/octet-stream' });
}

/**
 * Download a message ``DataBlock``: base64 payloads become a Blob download;
 * http(s) URLs are fetched (with auth when same-origin API) then saved.
 */
export async function downloadDataBlock(block: DataBlock): Promise<void> {
	const fileName = attachmentFileName(block);

	if (block.source.type === 'base64') {
		if (!block.source.data) {
			throw new Error('Attachment has no data yet');
		}
		const blob = dataBlockToBlob(block);
		const objectUrl = URL.createObjectURL(blob);
		try {
			triggerBrowserDownload(objectUrl, fileName);
		} finally {
			// Revoke after the click has been processed.
			window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
		}
		return;
	}

	const url = block.source.url;
	if (!url) throw new Error('Attachment URL is empty');

	// Remote / API URLs: fetch then save so Authorization can be attached.
	if (/^https?:\/\//i.test(url) || url.startsWith('/')) {
		const headers: Record<string, string> = {};
		const token = getAccessToken();
		if (token) headers.Authorization = `Bearer ${token}`;
		const res = await fetch(url.startsWith('/') ? `${getBaseUrl()}${url}` : url, {
			headers,
		});
		if (res.status === 401) {
			forceLogout();
			throw new Error('登录已过期，请重新登录');
		}
		if (!res.ok) {
			throw new Error(`Download failed (${res.status})`);
		}
		const blob = await res.blob();
		const objectUrl = URL.createObjectURL(blob);
		try {
			triggerBrowserDownload(objectUrl, fileName);
		} finally {
			window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
		}
		return;
	}

	// file:// or other schemes — open in a new tab as a last resort.
	window.open(url, '_blank', 'noopener,noreferrer');
}

export interface WorkspaceDownloadParams {
	agentId: string;
	sessionId: string;
	path: string;
	fileName?: string;
}

/**
 * Mint a short-lived token and navigate the browser to
 * ``GET /workspace/files?...&download=true`` so the file streams to disk.
 */
export async function downloadWorkspacePath(params: WorkspaceDownloadParams): Promise<void> {
	const { agentId, sessionId, path, fileName } = params;
	const base = getBaseUrl().replace(/\/$/, '');
	const tokenUrl = new URL('/workspace/files/download-token', `${base}/`);
	tokenUrl.searchParams.set('agent_id', agentId);
	tokenUrl.searchParams.set('session_id', sessionId);
	tokenUrl.searchParams.set('path', path);

	const headers: Record<string, string> = { 'Content-Type': 'application/json' };
	const token = getAccessToken();
	if (token) headers.Authorization = `Bearer ${token}`;

	const mint = await fetch(tokenUrl.toString(), { method: 'POST', headers });
	if (mint.status === 401) {
		forceLogout();
		throw new Error('登录已过期，请重新登录');
	}
	if (!mint.ok) {
		const detail = await mint.text();
		throw new Error(detail || `Failed to mint download token (${mint.status})`);
	}
	const body = (await mint.json()) as { token: string };
	const fileUrl = new URL('/workspace/files', `${base}/`);
	fileUrl.searchParams.set('agent_id', agentId);
	fileUrl.searchParams.set('session_id', sessionId);
	fileUrl.searchParams.set('path', path);
	fileUrl.searchParams.set('download', 'true');
	fileUrl.searchParams.set('token', body.token);

	const name =
		fileName ||
		path
			.replace(/\\/g, '/')
			.split('/')
			.filter(Boolean)
			.pop() ||
		'download';
	// Prefer fetch+blob so we keep control of the filename; token auth is
	// in the query string so a bare navigation would also work.
	const res = await fetch(fileUrl.toString());
	if (!res.ok) {
		throw new Error(`Download failed (${res.status})`);
	}
	const blob = await res.blob();
	const objectUrl = URL.createObjectURL(blob);
	try {
		triggerBrowserDownload(objectUrl, name);
	} finally {
		window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
	}
}
