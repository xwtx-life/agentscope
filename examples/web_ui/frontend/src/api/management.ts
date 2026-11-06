import { client } from './client';

export interface ManagedSession {
	id: string;
	name: string;
	created_at: string;
	origin: string;
}

export interface ManagedAgent {
	id: string;
	name: string;
	created_at: string;
	sessions: ManagedSession[];
}

export interface TrashAgentItem {
	id: string;
	name: string;
	deleted_at: string;
	purge_at: string;
	session_count: number;
}

export interface TrashSessionItem {
	id: string;
	agent_id: string;
	agent_name: string;
	name: string;
	deleted_at: string;
	purge_at: string;
}

export interface AgentUserInfo {
	user_id: string;
	display_name: string;
	session_count: number;
	is_owner: boolean;
}

export const managementApi = {
	tree: () =>
		client.get<{ agents: ManagedAgent[] }>('/management/tree'),

	trash: () =>
		client.get<{
			retention_days: number;
			agents: TrashAgentItem[];
			sessions: TrashSessionItem[];
		}>('/management/trash'),

	getRetention: () =>
		client.get<{ retention_days: number }>('/management/settings/retention'),

	setRetention: (retention_days: number) =>
		client.put<{ retention_days: number }>('/management/settings/retention', {
			retention_days,
		}),

	listAgentUsers: (agentId: string) =>
		client.get<AgentUserInfo[]>(`/management/agents/${agentId}/users`),

	softDeleteAgent: (agentId: string) =>
		client.post<{ deleted: boolean; users: AgentUserInfo[] }>(
			`/management/agents/${agentId}/soft-delete`,
		),

	restoreAgent: (agentId: string) =>
		client.post(`/management/agents/${agentId}/restore`),

	softDeleteSession: (sessionId: string, agentId: string) =>
		client.post(`/management/sessions/${sessionId}/soft-delete`, undefined, {
			agent_id: agentId,
		}),

	restoreSession: (sessionId: string, agentId: string) =>
		client.post(`/management/sessions/${sessionId}/restore`, undefined, {
			agent_id: agentId,
		}),

	purge: () =>
		client.post<{
			purged_agents: number;
			purged_sessions: number;
			retention_days: number;
		}>('/management/purge'),
};
