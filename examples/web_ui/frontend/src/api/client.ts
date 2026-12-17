import { toast } from 'sonner';

import { localizeApiDetail } from '@/lib/localize-api-detail';

const FIXED_SERVER_URL = 'http://41.240.32.95:18082';

export const getBaseUrl = () =>
	localStorage.getItem('server_url') || FIXED_SERVER_URL;
export const getAccessToken = () => localStorage.getItem('access_token') ?? '';
export const getUserId = () =>
	localStorage.getItem('user_id') ?? localStorage.getItem('username') ?? '';
/** Display name cached after login — not used for auth. */
export const getUsername = () => localStorage.getItem('username') ?? '';

/** Fixed destination and identity for work that outlives the current view. */
export interface ApiScope {
	readonly baseUrl: string;
	readonly userId: string;
}

/**
 * Structured error thrown for non-2xx HTTP responses.
 * `message` contains the human-readable detail extracted from the backend.
 */
export class ApiError extends Error {
	readonly status: number;
	readonly detail: string;
	readonly code?: string;

	constructor(status: number, detail: string, code?: string) {
		super(detail);
		this.name = 'ApiError';
		this.status = status;
		this.detail = detail;
		this.code = code;
	}
}

interface RequestOptions {
	method?: string;
	body?: unknown;
	params?: Record<string, string>;
	/** When true, suppresses the automatic error toast. Useful when the caller shows its own inline error UI. */
	silent?: boolean;
	signal?: AbortSignal;
	/** Overrides the stored server URL. Lets the setup page probe an address before persisting it. */
	baseUrl?: string;
	/** Overrides the stored user id (e.g. for scoped background/voice work). */
	userId?: string;
	/** Overrides the stored Bearer token (e.g. right after login before persist). */
	token?: string;
	/** When true, do not send Authorization (public endpoints). */
	anonymous?: boolean;
	/** Gives up after this many ms and reports {@link TIMEOUT_STATUS}. Off by default — a streaming chat is meant to stay open. */
	timeoutMs?: number;
}

export type ApiRequestOptions = Pick<
	RequestOptions,
	| 'baseUrl'
	| 'userId'
	| 'silent'
	| 'signal'
	| 'timeoutMs'
	| 'token'
	| 'anonymous'
>;

/** Reported when `timeoutMs` elapses. Real 408s come from a server, so either way the request did not complete in time. */
export const TIMEOUT_STATUS = 408;

function buildHeaders(
	hasBody: boolean,
	options: { userId?: string; token?: string; anonymous?: boolean } = {},
): Record<string, string> {
	const headers: Record<string, string> = {};
	if (hasBody) headers['Content-Type'] = 'application/json';
	const userId = options.userId ?? getUserId();
	if (userId) headers['X-User-ID'] = userId;
	if (!options.anonymous) {
		const token = options.token ?? getAccessToken();
		if (token) headers['Authorization'] = `Bearer ${token}`;
	}
	return headers;
}

/** Parse the response body and extract the `detail` field if the backend returned JSON. */
async function extractErrorDetail(res: Response): Promise<{ detail: string; code?: string }> {
	const text = await res.text();
	try {
		const json = JSON.parse(text) as { detail?: unknown };
		if (typeof json.detail === 'string') return { detail: json.detail };
		if (json.detail && typeof json.detail === 'object') {
			const detail = json.detail as { message?: unknown; code?: unknown };
			if (typeof detail.message === 'string')
				return {
					detail: detail.message,
					code: typeof detail.code === 'string' ? detail.code : undefined,
				};
		}
		if (json.detail !== undefined) return { detail: JSON.stringify(json.detail) };
	} catch {
		// not JSON – fall through
	}
	return { detail: text || res.statusText };
}

async function streamRequest(path: string, options: RequestOptions = {}): Promise<Response> {
	const {
		method = 'GET',
		body,
		params,
		signal,
		silent = false,
		baseUrl,
		userId,
		token,
		anonymous,
		timeoutMs,
	} = options;
	const url = new URL(path, baseUrl ?? getBaseUrl());
	if (params) {
		Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
	}

	// AbortSignal.timeout aborts with a TimeoutError, which is what lets the
	// catch below tell "too slow" apart from the caller's own cancellation.
	const deadline = timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined;
	const combined =
		deadline && signal ? AbortSignal.any([signal, deadline]) : (deadline ?? signal);

	let res: Response;
	try {
		const isFormData = body instanceof FormData;
		res = await fetch(url.toString(), {
			method,
			headers: buildHeaders(body !== undefined && !isFormData, {
				userId,
				token,
				anonymous,
			}),
			body: isFormData
				? body
				: body !== undefined
					? JSON.stringify(body)
					: undefined,
			signal: combined,
		});
	} catch (e) {
		// An abort is the caller's own doing — pass it through untouched.
		if (e instanceof DOMException && e.name === 'AbortError') throw e;
		// A server that accepts the connection then stalls would otherwise
		// leave the caller waiting forever.
		const timedOut = e instanceof DOMException && e.name === 'TimeoutError';
		// Otherwise fetch only rejects when the request never reached the
		// server: wrong address, DNS failure, refused connection, blocked
		// preflight. Status 0 distinguishes that from any HTTP-level failure.
		const error = timedOut
			? new ApiError(TIMEOUT_STATUS, '服务器响应超时，请稍后重试。')
			: new ApiError(0, '无法连接服务器，请检查服务器地址与网络。');
		if (!silent) toast.error(error.detail);
		throw error;
	}

	if (!res.ok) {
		const { detail: rawDetail, code } = await extractErrorDetail(res);
		const detail = localizeApiDetail(rawDetail);
		const error = new ApiError(res.status, detail, code);
		// Authenticated request got 401 → session expired / invalid; force re-login.
		// Skip for anonymous endpoints (e.g. wrong password on /auth/login).
		if (res.status === 401 && !anonymous) {
			forceLogout(detail);
			throw error;
		}
		if (!silent) toast.error(detail);
		throw error;
	}

	return res;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
	const res = await streamRequest(path, options);
	if (res.status === 204) return undefined as T;
	return res.json() as Promise<T>;
}

export const client = {
	get: <T>(
		path: string,
		params?: Record<string, string>,
		options?: ApiRequestOptions,
	) => request<T>(path, { method: 'GET', params, ...options }),
	post: <T>(
		path: string,
		body?: unknown,
		params?: Record<string, string>,
		options?: ApiRequestOptions,
	) => request<T>(path, { method: 'POST', body, params, ...options }),
	put: <T>(
		path: string,
		body?: unknown,
		params?: Record<string, string>,
		options?: ApiRequestOptions,
	) => request<T>(path, { method: 'PUT', body, params, ...options }),
	patch: <T>(
		path: string,
		body?: unknown,
		params?: Record<string, string>,
		options?: ApiRequestOptions,
	) => request<T>(path, { method: 'PATCH', body, params, ...options }),
	delete: <T = void>(
		path: string,
		params?: Record<string, string>,
		options?: ApiRequestOptions,
	) => request<T>(path, { method: 'DELETE', params, ...options }),
	stream: (path: string, options?: RequestOptions) => streamRequest(path, options),
};

/** Persist login session after a successful register / login. */
export function persistSession(accessToken: string, username: string) {
	localStorage.setItem('access_token', accessToken);
	localStorage.setItem('username', username);
}

/** Clear auth session (keeps server_url). */
export function clearSession() {
	localStorage.removeItem('access_token');
	localStorage.removeItem('user_id');
	localStorage.removeItem('username');
	localStorage.removeItem('user_role');
	localStorage.removeItem('department_name');
}

/** Decode JWT `exp` (seconds). Returns null if the token is not a JWT or has no exp. */
function getTokenExpiryMs(token: string): number | null {
	try {
		const parts = token.split('.');
		if (parts.length < 2) return null;
		const payload = JSON.parse(atob(parts[1]!.replace(/-/g, '+').replace(/_/g, '/'))) as {
			exp?: unknown;
		};
		return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
	} catch {
		return null;
	}
}

export function isTokenExpired(token = getAccessToken()): boolean {
	if (!token) return true;
	const expMs = getTokenExpiryMs(token);
	// No exp claim → treat as valid; server will still reject if invalid.
	if (expMs === null) return false;
	return expMs <= Date.now();
}

export function isLoggedIn() {
	const token = getAccessToken();
	if (!token || !getBaseUrl()) return false;
	if (isTokenExpired(token)) {
		clearSession();
		return false;
	}
	return true;
}

let logoutInFlight = false;

/**
 * Clear the session and redirect to the login page.
 * Deduplicates concurrent 401s so the user only sees one toast / redirect.
 */
export function forceLogout(message?: string) {
	if (logoutInFlight) return;
	logoutInFlight = true;
	clearSession();
	const path = window.location.pathname;
	const onAuthPage = path.startsWith('/login') || path.startsWith('/register');
	if (!onAuthPage) {
		toast.error(message || '登录已过期，请重新登录');
		window.location.replace('/login');
	} else {
		logoutInFlight = false;
	}
}
