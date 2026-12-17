import { useState, useEffect, useCallback } from 'react';

import { workspaceApi } from '@/api';
import type { MCPClient, MCPClientStatus, Skill } from '@/api';
import type { UploadOptions } from '@/api/workspace';

export function useWorkspace(
	agentId: string | null,
	sessionId: string | null,
	_mcpVisible = false,
) {
	void _mcpVisible;
	const [mcps, setMcps] = useState<MCPClientStatus[]>([]);
	const [skills, setSkills] = useState<Skill[]>([]);
	const [loading, setLoading] = useState(false);
	const [refreshing, setRefreshing] = useState(false);
	const [skillsLoading, setSkillsLoading] = useState(false);
	const [mcpError, setMcpError] = useState<Error | null>(null);
	const [skillsError, setSkillsError] = useState<Error | null>(null);

	const refetch = useCallback(async () => {
		// MCP disabled for this deployment — do not hit /workspace/mcp.
		setMcps([]);
		setLoading(false);
		setRefreshing(false);
		setMcpError(null);
	}, []);

	const refetchSkills = useCallback(async () => {
		if (!agentId || !sessionId) {
			setSkills([]);
			return;
		}
		setSkillsError(null);
		setSkillsLoading(true);
		try {
			setSkills(await workspaceApi.skill.list(agentId, sessionId));
		} catch (e) {
			setSkillsError(e as Error);
		} finally {
			setSkillsLoading(false);
		}
	}, [agentId, sessionId]);

	useEffect(() => {
		refetch();
	}, [refetch]);
	useEffect(() => {
		refetchSkills();
	}, [refetchSkills]);

	const addMcps = useCallback(async (_clients: MCPClient[]) => {
		void _clients;
		throw new Error('MCP is disabled on this deployment.');
	}, []);

	const addMcpsFromLibrary = useCallback(async (_mcpIds: string[]) => {
		void _mcpIds;
		throw new Error('MCP is disabled on this deployment.');
	}, []);

	const removeMcp = useCallback(async (_mcpName: string) => {
		void _mcpName;
		throw new Error('MCP is disabled on this deployment.');
	}, []);

	const setMcpEnabled = useCallback(
		async (_mcpName: string, _enabled: boolean) => {
			void _mcpName;
			void _enabled;
			throw new Error('MCP is disabled on this deployment.');
		},
		[],
	);

	const setMcpToolEnabled = useCallback(
		async (_mcpName: string, _toolName: string, _enabled: boolean) => {
			void _mcpName;
			void _toolName;
			void _enabled;
			throw new Error('MCP is disabled on this deployment.');
		},
		[],
	);

	const uploadSkill = useCallback(
		async (files: File[], options: UploadOptions = {}) => {
			if (!agentId || !sessionId) throw new Error('No agent/session selected');
			await workspaceApi.skill.upload(agentId, sessionId, files, options);
			await refetchSkills();
		},
		[agentId, sessionId, refetchSkills],
	);

	const addSkillsFromLibrary = useCallback(
		async (skillIds: string[]) => {
			if (!agentId || !sessionId) throw new Error('No agent/session selected');
			const result = await workspaceApi.skill.addFromLibrary(agentId, sessionId, skillIds);
			await refetchSkills();
			// Reported per skill, so a partial success is still a success
			// for what landed; surface only what did not.
			const failures = Object.entries(result.failed);
			if (failures.length > 0) {
				throw new Error(failures.map(([name, why]) => `${name}: ${why}`).join('\n'));
			}
		},
		[agentId, sessionId, refetchSkills],
	);

	const removeSkill = useCallback(
		async (skillName: string) => {
			if (!agentId || !sessionId) throw new Error('No agent/session selected');
			await workspaceApi.skill.remove(skillName, agentId, sessionId);
			await refetchSkills();
		},
		[agentId, sessionId, refetchSkills],
	);

	return {
		mcps,
		loading,
		refreshing,
		mcpError,
		error: mcpError ?? skillsError,
		refetch,
		addMcps,
		addMcpsFromLibrary,
		removeMcp,
		setMcpEnabled,
		setMcpToolEnabled,
		skills,
		skillsLoading,
		uploadSkill,
		addSkillsFromLibrary,
		removeSkill,
	};
}
