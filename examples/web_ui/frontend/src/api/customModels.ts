import { client } from './client';
import type { EmbeddingModelCard, ModelCard } from './types';

export type CustomModelKind = 'chat' | 'embedding';

export interface CustomModelCard extends Omit<ModelCard, 'type' | 'context_size' | 'output_size'> {
	type: 'chat_model' | 'embedding_model';
	kind?: CustomModelKind;
	custom?: boolean;
	context_size?: number | null;
	output_size?: number | null;
	/** Embedding output dimensions (required when kind is embedding). */
	dimensions?: number | null;
	supported_dimensions?: number[] | null;
	/** Default chat parameters applied when this model is selected. */
	parameters?: Record<string, unknown>;
	/** Extra OpenAI-compatible request body (NewAPI / gateway fields). */
	extra_body?: Record<string, unknown> | null;
}

export interface CustomModelCreateBody {
	name: string;
	label?: string | null;
	kind?: CustomModelKind;
	context_size?: number;
	output_size?: number;
	dimensions?: number | null;
	parameters?: Record<string, unknown>;
	extra_body?: Record<string, unknown> | null;
}

/** Map a custom embedding card into the KB / EmbeddingSelect shape. */
export function asEmbeddingModelCard(card: CustomModelCard): EmbeddingModelCard {
	return {
		type: 'embedding_model',
		name: card.name,
		label: card.label || card.name,
		status: 'active',
		input_types: card.input_types?.length ? card.input_types : ['text/plain'],
		output_types: ['application/x-embedding'],
		context_size: card.context_size ?? null,
		dimensions: card.dimensions && card.dimensions > 0 ? card.dimensions : 1536,
		supported_dimensions: card.supported_dimensions ?? null,
		parameter_schema: card.parameter_schema ?? {},
		parameter_overrides: card.parameters_overrides ?? {},
	};
}

export function isCustomEmbedding(card: CustomModelCard): boolean {
	return card.kind === 'embedding' || card.type === 'embedding_model';
}

export function isCustomChat(card: CustomModelCard): boolean {
	return !isCustomEmbedding(card);
}

export const customModelsApi = {
	list: (credentialId: string) =>
		client.get<CustomModelCard[]>(`/custom-models/${credentialId}`),

	add: (credentialId: string, body: CustomModelCreateBody) =>
		client.post<CustomModelCard>(`/custom-models/${credentialId}`, body),

	update: (credentialId: string, modelName: string, body: CustomModelCreateBody) =>
		client.patch<CustomModelCard>(
			`/custom-models/${credentialId}/${encodeURIComponent(modelName)}`,
			body,
		),

	remove: (credentialId: string, modelName: string) =>
		client.delete(`/custom-models/${credentialId}/${encodeURIComponent(modelName)}`),
};
