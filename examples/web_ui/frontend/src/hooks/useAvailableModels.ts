import { useQuery } from '@tanstack/react-query';

import { credentialApi, customModelsApi } from '@/api';
import type { CredentialView, ModelCard } from '@/api';
import { isCustomChat, type CustomModelCard } from '@/api/customModels';

export interface CredentialWithModels {
	credential: CredentialView;
	models: ModelCard[];
}

/**
 * Fetches all credentials and their available chat models, grouped by provider.
 * Built-in catalogues are never shown — only user-added custom chat models.
 * Embedding customs live under the credential Embedding tab / KB picker.
 */
async function fetchGroups(): Promise<Record<string, CredentialWithModels[]>> {
	const { credentials } = await credentialApi.list();
	const result: Record<string, CredentialWithModels[]> = {};

	await Promise.all(
		credentials.map(async (credential) => {
			const type = credential.data.type as string | undefined;
			if (!type) return;
			if (!result[type]) result[type] = [];
			try {
				const custom = await customModelsApi
					.list(credential.id)
					.catch(() => [] as CustomModelCard[]);
				const merged = custom
					.filter(isCustomChat)
					.map((m) => m as unknown as ModelCard)
					.sort((a, b) => {
						const byReleaseDate = (b.release_date ?? '').localeCompare(
							a.release_date ?? '',
						);
						return (
							byReleaseDate ||
							b.name.localeCompare(a.name, undefined, { numeric: true })
						);
					});
				result[type].push({ credential, models: merged });
			} catch {
				result[type].push({ credential, models: [] });
			}
		}),
	);

	return result;
}

/**
 * Cache key for the grouped model list. Exported so a credential change —
 * which moves what these groups contain — can invalidate it.
 */
export const AVAILABLE_MODELS_KEY = ['available-models'];

export function useAvailableModels() {
	const { data, isPending, error } = useQuery({
		queryKey: AVAILABLE_MODELS_KEY,
		queryFn: fetchGroups,
	});

	return {
		groups: data ?? {},
		loading: isPending,
		error: error as Error | null,
	};
}
