import { useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, Pencil, Plus, Trash2, Pen } from 'lucide-react';
import { useState, useEffect, useCallback } from 'react';
import { toast } from 'sonner';

import {
	credentialApi,
	customModelsApi,
	embeddingModelApi,
	modelApi,
	ttsModelApi,
	type CustomModelCard,
} from '@/api';
import type {
	CredentialView,
	CredentialSchema,
	EmbeddingModelCard,
	ModelCard,
	TTSModelCard,
} from '@/api';
import { CreateCredentialDialog } from '@/components/dialog/CreateCredentialDialog';
import { DeleteDialog } from '@/components/dialog/DeleteDialog';
import { EditCredentialDialog } from '@/components/dialog/EditCredentialDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@/components/ui/dialog';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';
import {
	Sidebar,
	SidebarContent,
	SidebarGroup,
	SidebarGroupContent,
	SidebarGroupLabel,
	SidebarHeader,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
} from '@/components/ui/sidebar';
import { Skeleton } from '@/components/ui/skeleton';
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AVAILABLE_MODELS_KEY } from '@/hooks/useAvailableModels';
import { useCredentials } from '@/hooks/useCredentials';
import { useTranslation } from '@/i18n/useI18n';
import { credentialUsesManualModels } from '@/lib/credential-models';
import { cn } from '@/lib/utils';
import { formatNumber } from '@/utils/common.ts';

/** Which model list the detail panel is showing. */
type ModelTab = 'llm' | 'tts' | 'embedding';

/** A row in the model table — one of the three card shapes. */
type ModelRow = ModelCard | TTSModelCard | EmbeddingModelCard | CustomModelCard;

function isCustomModel(model: ModelRow): model is CustomModelCard {
	return 'custom' in model && model.custom === true;
}

// ─── Masked value ─────────────────────────────────────────────────────────────

function MaskedValue({ value }: { value: string }) {
	const [visible, setVisible] = useState(false);
	const masked = value.length > 8 ? value.slice(0, 4) + '••••••••' + value.slice(-4) : '••••••••';
	return (
		<span className="flex items-center gap-x-1.5 font-mono text-sm">
			{visible ? value : masked}
			<Button
				size={'icon-sm'}
				className="text-text-tertiary hover:text-foreground"
				variant={'ghost'}
				onClick={() => setVisible((v) => !v)}
			>
				{visible ? <EyeOff /> : <Eye />}
			</Button>
		</span>
	);
}

// ─── Model table ──────────────────────────────────────────────────────────────

/** MIME main-types that stand on their own in the ACCEPTS / OUTPUTS cells. */
const MODALITIES = new Set(['text', 'image', 'video', 'audio']);

/** Marks a model as reasoning-capable; not a real input modality. */
const THINKING_TYPE = 'application/x-thinking';

/** Dense-vector output of an embedding model. */
const EMBEDDING_TYPE = 'application/x-embedding';

/**
 * Collapse a model's MIME list into short modality labels. Anything
 * outside the four media types (PDFs, office documents, …) folds into a
 * single `file` entry so the cell stays one line.
 *
 * @param types - MIME types straight off the model card.
 * @returns De-duplicated labels in encounter order.
 */
function modalities(types: string[]): string[] {
	const out = new Set<string>();
	for (const type of types) {
		if (type === THINKING_TYPE) continue;
		if (type === EMBEDDING_TYPE) {
			out.add('vector');
			continue;
		}
		const main = type.split('/')[0];
		out.add(MODALITIES.has(main) ? main : 'file');
	}
	return [...out];
}

/** Inline pill sitting next to a model name (reasoning, realtime, status). */
function ModelTag({ children }: { children: React.ReactNode }) {
	return (
		<span className="rounded bg-surface-muted px-1.75 py-0.5 font-mono text-[9px] tracking-[0.06em] uppercase text-text-secondary">
			{children}
		</span>
	);
}

function HeadCell({ children }: { children?: React.ReactNode }) {
	return (
		<TableHead className="h-auto bg-muted px-4 py-2.25 font-mono text-[9.5px] font-normal tracking-widest uppercase text-text-tertiary">
			{children}
		</TableHead>
	);
}

/** Numeric / modality cell — mono, one step darker than the head row. */
function DataCell({ children, size }: { children: React.ReactNode; size: '11' | '11.5' }) {
	return (
		<TableCell
			className={cn(
				'px-4 py-2.5 font-mono text-text-secondary',
				size === '11' ? 'text-[11px]' : 'text-[11.5px]',
			)}
		>
			{children}
		</TableCell>
	);
}

interface ModelTableProps {
	/** Rows to render; the shape must match `variant`. */
	models: ModelRow[];
	/** Drives which numeric columns sit between MODEL and ACCEPTS. */
	variant: ModelTab;
	/** Open the edit dialog for a custom model (LLM / embedding). */
	onEditCustom?: (model: CustomModelCard) => void;
	/** Remove a user-defined custom model (LLM / embedding). */
	onDeleteCustom?: (modelName: string) => void;
	/** Whether the viewer may manage custom models. */
	canManageCustom?: boolean;
}

/**
 * The model list as a table: one row per model, sizes and modalities in
 * their own columns rather than repeated label/value pairs per card.
 *
 * @param models - Rows to render.
 * @param variant - Which column set applies.
 * @returns The bordered table plus its legend.
 */
function ModelTable({
	models,
	variant,
	onEditCustom,
	onDeleteCustom,
	canManageCustom,
}: ModelTableProps) {
	const { t } = useTranslation();
	const isChat = variant === 'llm';
	const isEmbedding = variant === 'embedding';
	const showActions =
		(isChat || isEmbedding) && (!!onDeleteCustom || !!onEditCustom);

	return (
		<div>
			<div className="overflow-x-auto rounded-[16px] border border-border">
				<Table className="min-w-[500px]">
					<TableHeader>
						<TableRow className="border-border hover:bg-transparent">
							<HeadCell>{t('credential.table.model')}</HeadCell>
							{(isChat || isEmbedding) && (
								<HeadCell>{t('credential.table.context')}</HeadCell>
							)}
							{isChat && <HeadCell>{t('credential.table.maxOutput')}</HeadCell>}
							{isEmbedding && <HeadCell>{t('credential.table.dimensions')}</HeadCell>}
							<HeadCell>{t('credential.table.accepts')}</HeadCell>
							<HeadCell>{t('credential.table.outputs')}</HeadCell>
							{showActions && <HeadCell />}
						</TableRow>
					</TableHeader>
					<TableBody>
						{models.map((model) => {
							const chat = isChat ? (model as ModelCard) : null;
							const embed = isEmbedding ? (model as EmbeddingModelCard) : null;
							const tts = variant === 'tts' ? (model as TTSModelCard) : null;
							const context = chat?.context_size ?? embed?.context_size;
							const custom = isCustomModel(model);
							return (
								<TableRow
									key={chat ? `${chat.model_class}:${chat.name}` : model.name}
									className="border-border hover:bg-row-hover"
								>
									<TableCell className="px-4 py-2.5 text-[12.5px] text-foreground">
										<span className="flex items-center gap-x-2">
											<span
												className="min-w-0 flex-1 truncate"
												title={model.name}
											>
												{model.label || model.name}
											</span>
											{custom && (
												<ModelTag>{t('credential.customTag')}</ModelTag>
											)}
											{model.input_types.includes(THINKING_TYPE) && (
												<ModelTag>{t('credential.reasoning')}</ModelTag>
											)}
											{tts?.realtime && (
												<ModelTag>{t('credential.realtime')}</ModelTag>
											)}
											{model.status !== 'active' && (
												<ModelTag>{model.status}</ModelTag>
											)}
										</span>
									</TableCell>
									{(isChat || isEmbedding) && (
										<DataCell size="11.5">
											{context ? formatNumber(context) : '—'}
										</DataCell>
									)}
									{isChat && (
										<DataCell size="11.5">
											{chat?.output_size
												? formatNumber(chat.output_size)
												: '—'}
										</DataCell>
									)}
									{isEmbedding && (
										<DataCell size="11.5">{embed?.dimensions ?? '—'}</DataCell>
									)}
									<DataCell size="11">
										{modalities(model.input_types).join(' · ') || '—'}
									</DataCell>
									<DataCell size="11">
										{modalities(model.output_types).join(' · ') || '—'}
									</DataCell>
									{showActions && (
										<TableCell className="px-2 py-1.5 w-20">
											{custom && canManageCustom && (
												<div className="flex items-center gap-0.5">
													{onEditCustom && (
														<Button
															size="icon-xs"
															variant="ghost"
															className="text-text-tertiary"
															onClick={() =>
																onEditCustom(model as CustomModelCard)
															}
															title={t('common.edit')}
														>
															<Pencil className="size-3.5" />
														</Button>
													)}
													{onDeleteCustom && (
														<Button
															size="icon-xs"
															variant="ghost"
															className="text-text-tertiary hover:text-destructive"
															onClick={() => onDeleteCustom(model.name)}
															title={t('common.delete')}
														>
															<Trash2 className="size-3.5" />
														</Button>
													)}
												</div>
											)}
										</TableCell>
									)}
								</TableRow>
							);
						})}
					</TableBody>
				</Table>
			</div>
			<p className="mt-2.5 text-[11px] text-muted-foreground">
				{t('credential.table.legend')}
			</p>
		</div>
	);
}

// ─── Detail panel ─────────────────────────────────────────────────────────────

interface DetailPanelProps {
	credential: CredentialView;
	schema: CredentialSchema | null;
	onEdit: () => void;
	onDelete: () => void;
}

function DetailPanel({ credential, schema, onEdit, onDelete }: DetailPanelProps) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const [models, setModels] = useState<ModelRow[]>([]);
	const [ttsModels, setTtsModels] = useState<TTSModelCard[]>([]);
	const [embeddingModels, setEmbeddingModels] = useState<EmbeddingModelCard[]>([]);
	const [modelsLoading, setModelsLoading] = useState(false);
	const [tab, setTab] = useState<ModelTab>('llm');
	const [addOpen, setAddOpen] = useState(false);
	/** When set, the dialog updates this model id instead of creating. */
	const [editingName, setEditingName] = useState<string | null>(null);
	const [modelId, setModelId] = useState('');
	const [modelLabel, setModelLabel] = useState('');
	const [contextSize, setContextSize] = useState('128000');
	const [outputSize, setOutputSize] = useState('8192');
	const [parametersJson, setParametersJson] = useState('');
	const [extraBodyJson, setExtraBodyJson] = useState('');
	const [saving, setSaving] = useState(false);

	const type = credential.data.type as string | undefined;
	const manualOnly = credentialUsesManualModels(credential);
	const shown = tab === 'llm' ? models : tab === 'tts' ? ttsModels : embeddingModels;
	const total = models.length + ttsModels.length + embeddingModels.length;

	const reloadModels = useCallback(async () => {
		if (!type) return;
		setModelsLoading(true);
		try {
			const customOnly = credentialUsesManualModels(credential);
			const [builtin, custom, tts, embeddings] = await Promise.all([
				customOnly
					? Promise.resolve([] as ModelCard[])
					: modelApi
							.list(type)
							.then((res) => res.models)
							.catch(() => [] as ModelCard[]),
				customModelsApi.list(credential.id).catch(() => [] as CustomModelCard[]),
				customOnly
					? Promise.resolve([] as TTSModelCard[])
					: ttsModelApi
							.list(type)
							.then((res) => res.models)
							.catch(() => [] as TTSModelCard[]),
				customOnly
					? Promise.resolve([] as EmbeddingModelCard[])
					: embeddingModelApi
							.list(type)
							.then((res) => res.models)
							.catch(() => [] as EmbeddingModelCard[]),
			]);
			const customNames = new Set(custom.map((m) => m.name));
			setModels([
				...custom.map((m) => ({ ...m, custom: true as const })),
				...builtin.filter((m) => !customNames.has(m.name)),
			]);
			setTtsModels(tts);
			setEmbeddingModels(embeddings);
			if (customOnly) setTab('llm');
		} finally {
			setModelsLoading(false);
		}
	}, [credential, type]);

	// A credential switch can land on a provider with no TTS models at
	// all, which would leave the tab pointing at an empty list.
	useEffect(() => setTab('llm'), [credential.id]);

	useEffect(() => {
		void reloadModels();
	}, [reloadModels]);

	const invalidatePickers = async () => {
		await queryClient.invalidateQueries({ queryKey: AVAILABLE_MODELS_KEY });
	};

	const resetAddForm = () => {
		setEditingName(null);
		setModelId('');
		setModelLabel('');
		setContextSize('128000');
		setOutputSize('8192');
		setParametersJson('');
		setExtraBodyJson('');
	};

	const openCreateCustom = () => {
		resetAddForm();
		setAddOpen(true);
	};

	const openEditCustom = (model: CustomModelCard) => {
		setEditingName(model.name);
		setModelId(model.name);
		setModelLabel(model.label || model.name);
		setContextSize(String(model.context_size || 128000));
		setOutputSize(String(model.output_size || 8192));
		const params = model.parameters ?? {};
		setParametersJson(
			Object.keys(params).length > 0 ? JSON.stringify(params, null, 2) : '',
		);
		const extra = model.extra_body ?? null;
		setExtraBodyJson(
			extra && Object.keys(extra).length > 0 ? JSON.stringify(extra, null, 2) : '',
		);
		setAddOpen(true);
	};

	const parseJsonObject = (raw: string, label: string): Record<string, unknown> | undefined => {
		if (!raw.trim()) return undefined;
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			throw new Error(t('credential.customModelJsonObject', { label }));
		}
		return parsed as Record<string, unknown>;
	};

	const handleSaveCustom = async (e: React.FormEvent) => {
		e.preventDefault();
		const name = modelId.trim();
		if (!name) return;
		setSaving(true);
		try {
			const ctx = Number(contextSize);
			const out = Number(outputSize);
			if (!Number.isInteger(ctx) || ctx <= 0) {
				throw new Error(t('credential.customModelPositiveInt', { label: t('credential.customModelContextSize') }));
			}
			if (!Number.isInteger(out) || out <= 0) {
				throw new Error(t('credential.customModelPositiveInt', { label: t('credential.customModelOutputSize') }));
			}
			const parameters = parseJsonObject(parametersJson, t('credential.customModelParameters')) ?? {};
			const extraBody = parseJsonObject(extraBodyJson, t('credential.customModelExtraBody')) ?? null;
			const body = {
				name,
				label: modelLabel.trim() || name,
				context_size: ctx,
				output_size: out,
				parameters,
				extra_body: extraBody,
			};
			if (editingName) {
				await customModelsApi.update(credential.id, editingName, body);
				toast.success(t('credential.customUpdated'));
			} else {
				await customModelsApi.add(credential.id, body);
				toast.success(t('credential.customAdded'));
			}
			setAddOpen(false);
			resetAddForm();
			await reloadModels();
			await invalidatePickers();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : t('common.error'));
		} finally {
			setSaving(false);
		}
	};

	const handleDeleteCustom = async (name: string) => {
		try {
			await customModelsApi.remove(credential.id, name);
			await reloadModels();
			await invalidatePickers();
			toast.success(t('credential.customRemoved'));
		} catch (err) {
			toast.error(err instanceof Error ? err.message : t('common.error'));
		}
	};

	// Fields to display: use schema properties order, skip id/type/const fields
	const displayFields = schema
		? Object.entries(schema.properties).filter(
				([key, prop]) => key !== 'id' && key !== 'type' && prop.const === undefined,
			)
		: Object.entries(credential.data)
				.filter(([key]) => key !== 'id' && key !== 'type')
				.map(
					([key]) =>
						[key, { title: key, writeOnly: false }] as [
							string,
							{ title: string; writeOnly: boolean },
						],
				);

	const name = (credential.data.name as string | undefined) ?? credential.id;

	return (
		<div className="flex h-full flex-col">
			{/* Header */}
			<div className="shrink-0 flex items-start justify-between gap-x-4 p-[18px_18px_16px]">
				<div className="flex flex-col gap-y-1">
					<span className="text-foreground text-lg font-medium tracking-[-0.015em]">
						{name}
					</span>
					<span className="font-mono text-text-data text-sm">{type}</span>
					{!credential.editable && (
						<Badge variant="secondary" title={t('common.readOnlyTooltip')}>
							{t('common.readOnly')}
						</Badge>
					)}
				</div>
				<div className="flex items-center gap-x-2 shrink-0">
					<Button
						size="icon-sm"
						variant="ghost"
						className="text-text-tertiary hover:text-foreground"
						onClick={onEdit}
						disabled={!credential.editable}
						tooltip={credential.editable ? undefined : t('common.readOnlyTooltip')}
					>
						<Pen />
					</Button>
					<Button
						size="icon-sm"
						variant="ghost"
						className="text-text-tertiary hover:bg-destructive/8 hover:text-destructive"
						onClick={onDelete}
						disabled={!credential.editable}
						tooltip={credential.editable ? undefined : t('common.readOnlyTooltip')}
					>
						<Trash2 />
					</Button>
				</div>
			</div>

			<Separator className="shrink-0" />

			<div className="min-h-0 flex-1 overflow-y-auto">
				{/* Fields */}
				<div className="flex flex-col gap-y-3 p-[20px_18px_0]">
					{displayFields.map(([key, prop]) => {
						const schemaProp = prop as {
							title?: string;
							writeOnly?: boolean;
							format?: string;
						};
						const label = schemaProp.title ?? key.replace(/_/g, ' ');
						const isSecret = schemaProp.writeOnly || schemaProp.format === 'password';
						const val = credential.data[key];
						if (val === undefined || val === null) return null;
						const strVal = String(val);
						return (
							<div
								key={key}
								className="grid grid-cols-[104px_1fr] gap-x-4.5 gap-y-3 items-baseline font-mono"
							>
								<span className="text-[10px] text-text-tertiary tracking-[0.12em] uppercase">
									{label}
								</span>
								{isSecret ? (
									<MaskedValue value={strVal} />
								) : (
									<span className="text-sm text-foreground break-all">
										{strVal}
									</span>
								)}
							</div>
						);
					})}
				</div>

				{/* Available Models */}
				<Tabs
					value={tab}
					onValueChange={(v) => setTab(v as ModelTab)}
					className="gap-0 px-[18px] pb-6"
				>
					<div className="mt-[30px] mb-3 flex items-center justify-between gap-2">
						<span className="flex items-center gap-x-2 text-[13.5px] font-medium text-foreground">
							{t('credential.availableModels')}
							<span className="font-mono text-[11px] text-text-data">{total}</span>
						</span>
						<div className="flex items-center gap-2">
							{credential.editable && (
								<Button
									size="sm"
									variant="outline"
									onClick={openCreateCustom}
								>
									<Plus className="size-3.5" />
									{t('credential.addCustomModel')}
								</Button>
							)}
							{!manualOnly && (ttsModels.length > 0 || embeddingModels.length > 0) && (
								<TabsList className="bg-surface-muted">
									<TabsTrigger
										value="llm"
										className="px-2.5 text-[11.5px] text-muted-foreground group-data-[variant=default]/tabs-list:data-active:shadow-tab!"
									>
										{t('common.llm')}
										<span className="font-mono text-[10px] text-text-data">
											{models.length}
										</span>
									</TabsTrigger>
									{ttsModels.length > 0 && (
										<TabsTrigger
											value="tts"
											className="px-2.5 text-[11.5px] text-muted-foreground group-data-[variant=default]/tabs-list:data-active:shadow-tab!"
										>
											{t('common.tts')}
											<span className="font-mono text-[10px] text-text-data">
												{ttsModels.length}
											</span>
										</TabsTrigger>
									)}
									{embeddingModels.length > 0 && (
										<TabsTrigger
											value="embedding"
											className="px-2.5 text-[11.5px] text-muted-foreground group-data-[variant=default]/tabs-list:data-active:shadow-tab!"
										>
											{t('common.embedding')}
											<span className="font-mono text-[10px] text-text-data">
												{embeddingModels.length}
											</span>
										</TabsTrigger>
									)}
								</TabsList>
							)}
						</div>
					</div>

					{modelsLoading ? (
						<Skeleton className="h-40 rounded-[16px]" />
					) : shown.length === 0 ? (
						<Empty className="border-none py-6">
							<EmptyHeader>
								<EmptyTitle>{t('credential.noModels')}</EmptyTitle>
								<EmptyDescription>
									{credential.editable
										? t('credential.noModelsCustomHint')
										: t('credential.noModelsDescription')}
								</EmptyDescription>
							</EmptyHeader>
						</Empty>
					) : (
						<>
							<TabsContent value="llm">
								<ModelTable
									models={models}
									variant="llm"
									canManageCustom={credential.editable}
									onEditCustom={openEditCustom}
									onDeleteCustom={handleDeleteCustom}
								/>
							</TabsContent>
							<TabsContent value="tts">
								<ModelTable models={ttsModels} variant="tts" />
							</TabsContent>
							<TabsContent value="embedding">
								<ModelTable models={embeddingModels} variant="embedding" />
							</TabsContent>
						</>
					)}
				</Tabs>
			</div>

			<Dialog
				open={addOpen}
				onOpenChange={(open) => {
					setAddOpen(open);
					if (!open) resetAddForm();
				}}
			>
				<DialogContent className="!w-[520px] !max-w-[520px]">
					<form onSubmit={(e) => void handleSaveCustom(e)}>
						<DialogHeader>
							<DialogTitle>
								{editingName
									? t('credential.editCustomModelTitle')
									: t('credential.addCustomModelTitle')}
							</DialogTitle>
							<DialogDescription>
								{t('credential.addCustomModelDescription')}
							</DialogDescription>
						</DialogHeader>
						<div className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto py-2">
							<Field>
								<FieldLabel htmlFor="custom-model-id">
									{t('credential.customModelId')}
								</FieldLabel>
								<Input
									id="custom-model-id"
									value={modelId}
									onChange={(e) => setModelId(e.target.value)}
									placeholder={t('credential.customModelPlaceholder')}
									required
									autoFocus
								/>
							</Field>
							<Field>
								<FieldLabel htmlFor="custom-model-label">
									{t('credential.customModelLabel')}
								</FieldLabel>
								<Input
									id="custom-model-label"
									value={modelLabel}
									onChange={(e) => setModelLabel(e.target.value)}
									placeholder={t('credential.customModelLabelPlaceholder')}
								/>
							</Field>
							<div className="grid grid-cols-2 gap-3">
								<Field>
									<FieldLabel htmlFor="custom-model-context">
										{t('credential.customModelContextSize')}
									</FieldLabel>
									<Input
										id="custom-model-context"
										type="number"
										min={1}
										value={contextSize}
										onChange={(e) => setContextSize(e.target.value)}
									/>
								</Field>
								<Field>
									<FieldLabel htmlFor="custom-model-output">
										{t('credential.customModelOutputSize')}
									</FieldLabel>
									<Input
										id="custom-model-output"
										type="number"
										min={1}
										value={outputSize}
										onChange={(e) => setOutputSize(e.target.value)}
									/>
								</Field>
							</div>
							<Field>
								<FieldLabel htmlFor="custom-model-parameters">
									{t('credential.customModelParameters')}
								</FieldLabel>
								<Textarea
									id="custom-model-parameters"
									value={parametersJson}
									onChange={(e) => setParametersJson(e.target.value)}
									placeholder='{"temperature": 0.7}'
									rows={3}
									className="font-mono text-xs"
								/>
								<FieldDescription>
									{t('credential.customModelParametersHint')}
								</FieldDescription>
							</Field>
							<Field>
								<FieldLabel htmlFor="custom-model-extra-body">
									{t('credential.customModelExtraBody')}
								</FieldLabel>
								<Textarea
									id="custom-model-extra-body"
									value={extraBodyJson}
									onChange={(e) => setExtraBodyJson(e.target.value)}
									placeholder='{"enable_thinking": false}'
									rows={3}
									className="font-mono text-xs"
								/>
								<FieldDescription>
									{t('credential.customModelExtraBodyHint')}
								</FieldDescription>
							</Field>
						</div>
						<DialogFooter>
							<Button
								type="button"
								variant="outline"
								onClick={() => setAddOpen(false)}
							>
								{t('common.cancel')}
							</Button>
							<Button type="submit" disabled={saving || !modelId.trim()}>
								{saving ? t('common.saving') : t('common.add')}
							</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
		</div>
	);
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export const CredentialPage = () => {
	const { t } = useTranslation();
	const { credentials, loading, remove, refetch } = useCredentials();
	const [schemas, setSchemas] = useState<CredentialSchema[]>([]);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [createOpen, setCreateOpen] = useState(false);
	const [createDefaultType, setCreateDefaultType] = useState<string | undefined>();
	const [editOpen, setEditOpen] = useState(false);
	const [deleteOpen, setDeleteOpen] = useState(false);

	useEffect(() => {
		credentialApi.schemas().then((res) => setSchemas(res.schemas));
	}, []);

	// Auto-select first credential
	useEffect(() => {
		if (!selectedId && credentials.length > 0) {
			setSelectedId(credentials[0].id);
		}
	}, [credentials, selectedId]);

	const selectedCredential = credentials.find((c) => c.id === selectedId) ?? null;
	const selectedSchema = selectedCredential
		? (schemas.find(
				(s) =>
					(s.properties.type?.const as string) ===
					(selectedCredential.data.type as string),
			) ?? null)
		: null;

	// Group credentials by type, then list all schema types (even empty ones)
	const groupedByType: Array<{ type: string; title: string; records: CredentialView[] }> =
		schemas.map((s) => {
			const type = s.properties.type?.const as string;
			return {
				type,
				title: s.title,
				records: credentials.filter((c) => c.data.type === type),
			};
		});

	// Split providers so the user's actual configuration leads, and the
	// (mostly empty) "add a provider" entries don't drown it out.
	const configuredGroups = groupedByType.filter((g) => g.records.length > 0);
	const totalConfigured = configuredGroups.reduce((n, g) => n + g.records.length, 0);

	const handleOpenCreate = useCallback((type?: string) => {
		setCreateDefaultType(type);
		setCreateOpen(true);
	}, []);

	const handleDelete = useCallback(async () => {
		if (!selectedCredential) return;
		await remove(selectedCredential.id);
		setSelectedId(null);
	}, [selectedCredential, remove]);

	return (
		<div className="flex h-full w-full p-2 gap-2">
			{/* Left sidebar */}
			<Sidebar collapsible="none" className="rounded-[22px]">
				<SidebarHeader className={'flex flex-col p-[20px_18px_14px] gap-y-1'}>
					<div className="text-xl font-medium tracking-[-0.02em] text-foreground">
						{t('common.credential')}
					</div>
					<div className="text-text-tertiary text-xs">{t('credential.subtitle')}</div>
				</SidebarHeader>
				{/*<Separator />*/}
				<SidebarContent>
					{loading ? (
						<div className="flex flex-col gap-y-2 p-4">
							{Array.from({ length: 3 }).map((_, i) => (
								<Skeleton key={i} className="h-8 rounded" />
							))}
						</div>
					) : groupedByType.length === 0 ? (
						<Empty className="border-none py-8">
							<EmptyHeader>
								<EmptyTitle>{t('credential.noProviders')}</EmptyTitle>
							</EmptyHeader>
						</Empty>
					) : (
						<>
							{/* Configured credentials lead — this is what the user actually set up. */}
							{configuredGroups.length > 0 && (
								<SidebarGroup className="mt-6 px-2 py-0">
									<SidebarGroupLabel className="justify-between">
										{t('credential.configured')}
										<span className="text-[10px] text-text-data font-mono">
											{totalConfigured}
										</span>
									</SidebarGroupLabel>
									<SidebarGroupContent>
										{configuredGroups.map(({ type, title, records }) => (
											<SidebarGroup key={type} className="mt-3 px-0 py-0">
												<SidebarGroupLabel>{title}</SidebarGroupLabel>
												<SidebarGroupContent>
													<SidebarMenu>
														{records.map((rec) => {
															const name =
																(rec.data.name as
																	| string
																	| undefined) ?? rec.id;
															return (
																<SidebarMenuItem key={rec.id}>
																	<SidebarMenuButton
																		isActive={
																			selectedId === rec.id
																		}
																		onClick={() =>
																			setSelectedId(rec.id)
																		}
																	>
																		<span className="min-w-0 flex-1 truncate">
																			{name}
																		</span>
																		{!rec.editable && (
																			<Badge
																				variant="secondary"
																				className="text-[10px] px-1 py-0"
																				title={t(
																					'common.readOnlyTooltip',
																				)}
																			>
																				{t(
																					'common.readOnly',
																				)}
																			</Badge>
																		)}
																	</SidebarMenuButton>
																</SidebarMenuItem>
															);
														})}
													</SidebarMenu>
												</SidebarGroupContent>
											</SidebarGroup>
										))}
									</SidebarGroupContent>
								</SidebarGroup>
							)}

							{/* Add credential — every provider is an entry point (including
							    configured ones, to add more under the same provider). */}
							<SidebarGroup className="mt-5 px-2 py-0">
								<SidebarGroupLabel>{t('credential.addProvider')}</SidebarGroupLabel>
								<SidebarGroupContent>
									<SidebarMenu>
										{groupedByType.map(({ type, title }) => (
											<SidebarMenuItem key={type}>
												<SidebarMenuButton
													onClick={() => handleOpenCreate(type)}
												>
													<Plus />
													<span className="min-w-0 flex-1 truncate">
														{title}
													</span>
												</SidebarMenuButton>
											</SidebarMenuItem>
										))}
									</SidebarMenu>
								</SidebarGroupContent>
							</SidebarGroup>
						</>
					)}
				</SidebarContent>
			</Sidebar>

			{/* Right detail */}
			<main className="flex-1 min-h-0 overflow-hidden rounded-[22px] bg-card shadow-panel">
				{selectedCredential ? (
					<DetailPanel
						credential={selectedCredential}
						schema={selectedSchema}
						onEdit={() => setEditOpen(true)}
						onDelete={() => setDeleteOpen(true)}
					/>
				) : (
					<div className="flex h-full items-center justify-center">
						<Empty className="border-none">
							<EmptyHeader>
								<EmptyTitle>{t('credential.selectHint')}</EmptyTitle>
								<EmptyDescription>
									{t('credential.selectHintDescription')}
								</EmptyDescription>
							</EmptyHeader>
						</Empty>
					</div>
				)}
			</main>

			{/* Dialogs */}
			<CreateCredentialDialog
				open={createOpen}
				onOpenChange={setCreateOpen}
				defaultType={createDefaultType}
				onCreated={() => refetch()}
			/>
			{selectedCredential && (
				<>
					<EditCredentialDialog
						open={editOpen}
						onOpenChange={setEditOpen}
						credential={selectedCredential}
						onUpdated={() => refetch()}
					/>
					<DeleteDialog
						open={deleteOpen}
						onOpenChange={setDeleteOpen}
						title={t('common.deleteTitle', {
							entity: t('credential.deleteEntity'),
							name:
								(selectedCredential.data.name as string | undefined) ??
								selectedCredential.id,
						})}
						description={t('common.deleteDescription')}
						onConfirm={handleDelete}
					/>
				</>
			)}
		</div>
	);
};
