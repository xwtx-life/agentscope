import { client } from './client';

export type AuditOperationType =
	| 'read'
	| 'create'
	| 'update'
	| 'delete'
	| 'login'
	| 'other';

export type AuditResult = 'success' | 'failure';

export interface AuditRecord {
	id: string;
	created_at: string;
	operator_id: string | null;
	operator_name: string | null;
	operation_type: AuditOperationType | string;
	operation: string;
	result: AuditResult | string;
	status_code: number;
	detail: string | null;
	method: string;
	path: string;
	query: string | null;
	client_ip: string | null;
	duration_ms: number | null;
}

export interface AuditListResponse {
	items: AuditRecord[];
	total: number;
	offset: number;
	limit: number;
}

export interface AuditListParams {
	offset?: number;
	limit?: number;
	operator_id?: string;
	operation_type?: string;
	result?: string;
	path_prefix?: string;
}

export const auditApi = {
	list: (params: AuditListParams = {}) => {
		const q: Record<string, string> = {};
		if (params.offset != null) q.offset = String(params.offset);
		if (params.limit != null) q.limit = String(params.limit);
		if (params.operator_id) q.operator_id = params.operator_id;
		if (params.operation_type) q.operation_type = params.operation_type;
		if (params.result) q.result = params.result;
		if (params.path_prefix) q.path_prefix = params.path_prefix;
		// Prefer /management (same auth surface as session admin APIs).
		return client.get<AuditListResponse>('/management/audit/logs', q);
	},
};
