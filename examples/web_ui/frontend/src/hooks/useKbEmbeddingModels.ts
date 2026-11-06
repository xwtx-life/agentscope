import { useCallback, useEffect, useState } from 'react';

import { credentialApi, knowledgeBaseApi } from '@/api';
import type { DimensionPolicy, EmbeddingModelCard, KbEmbeddingProvider } from '@/api';
import {
	asEmbeddingModelCard,
	customModelsApi,
	isCustomEmbedding,
	type CustomModelCard,
} from '@/api/customModels';

/**
 * Fetches embedding models for KB creation: server builtin catalogue
 * (if any) plus user-defined custom embedding models on each credential.
 */
export function useKbEmbeddingModels(refetchTrigger?: number) {
	const [providers, setProviders] = useState<KbEmbeddingProvider[]>([]);
	const [policy, setPolicy] = useState<DimensionPolicy | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<Error | null>(null);

	const refetch = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const [res, { credentials }] = await Promise.all([
				knowledgeBaseApi.listEmbeddingModels(),
				credentialApi.list(),
			]);
			setPolicy(res.policy);

			const byCred = new Map<string, KbEmbeddingProvider>();
			for (const p of res.providers) {
				byCred.set(p.credential.id, {
					credential: p.credential,
					models: [...p.models],
				});
			}

			await Promise.all(
				credentials.map(async (credential) => {
					const customs = await customModelsApi
						.list(credential.id)
						.catch(() => [] as CustomModelCard[]);
					const embeds = customs.filter(isCustomEmbedding).map(asEmbeddingModelCard);
					if (embeds.length === 0) return;

					const existing = byCred.get(credential.id);
					if (existing) {
						const names = new Set(existing.models.map((m) => m.name));
						const merged: EmbeddingModelCard[] = [
							...embeds.filter((m) => !names.has(m.name)),
							...existing.models,
						];
						byCred.set(credential.id, { credential, models: merged });
					} else {
						byCred.set(credential.id, { credential, models: embeds });
					}
				}),
			);

			setProviders([...byCred.values()].filter((p) => p.models.length > 0));
		} catch (e) {
			setError(e as Error);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void refetch();
	}, [refetch, refetchTrigger]);

	return { providers, policy, loading, error, refetch };
}
