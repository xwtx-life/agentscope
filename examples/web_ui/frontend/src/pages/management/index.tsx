import {
	ChevronDown,
	ChevronRight,
	Loader2,
	RotateCcw,
	Settings2,
	Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';

import {
	managementApi,
	type AgentUserInfo,
	type ManagedAgent,
	type TrashAgentItem,
	type TrashSessionItem,
} from '@/api';
import { DeleteDialog } from '@/components/dialog/DeleteDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from '@/components/ui/card';
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useTranslation } from '@/i18n/useI18n';

function formatTs(iso: string): string {
	try {
		return new Date(iso).toLocaleString();
	} catch {
		return iso;
	}
}

export function ManagementPage() {
	const { t } = useTranslation();
	const isAdmin = localStorage.getItem('user_role') === 'admin';

	const [tab, setTab] = useState('active');
	const [loading, setLoading] = useState(true);
	const [agents, setAgents] = useState<ManagedAgent[]>([]);
	const [trashAgents, setTrashAgents] = useState<TrashAgentItem[]>([]);
	const [trashSessions, setTrashSessions] = useState<TrashSessionItem[]>([]);
	const [retentionDays, setRetentionDays] = useState(7);
	const [expanded, setExpanded] = useState<Record<string, boolean>>({});

	const [deleteAgent, setDeleteAgent] = useState<ManagedAgent | null>(null);
	const [deleteUsers, setDeleteUsers] = useState<AgentUserInfo[]>([]);
	const [deleteSession, setDeleteSession] = useState<{
		agentId: string;
		sessionId: string;
		name: string;
	} | null>(null);

	const [settingsOpen, setSettingsOpen] = useState(false);
	const [retentionDraft, setRetentionDraft] = useState('7');
	const [savingRetention, setSavingRetention] = useState(false);

	const reload = useCallback(async () => {
		setLoading(true);
		try {
			const [tree, trash] = await Promise.all([
				managementApi.tree(),
				managementApi.trash(),
			]);
			setAgents(tree.agents);
			setTrashAgents(trash.agents);
			setTrashSessions(trash.sessions);
			setRetentionDays(trash.retention_days);
			setRetentionDraft(String(trash.retention_days));
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t('common.error'));
		} finally {
			setLoading(false);
		}
	}, [t]);

	useEffect(() => {
		void reload();
	}, [reload]);

	const openDeleteAgent = async (agent: ManagedAgent) => {
		try {
			const users = await managementApi.listAgentUsers(agent.id);
			setDeleteUsers(users);
			setDeleteAgent(agent);
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t('common.error'));
		}
	};

	const toggleExpand = (id: string) => {
		setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
	};

	const saveRetention = async () => {
		const days = Number.parseInt(retentionDraft, 10);
		if (!Number.isFinite(days) || days < 1 || days > 365) {
			toast.error(t('management.retentionInvalid'));
			return;
		}
		setSavingRetention(true);
		try {
			const res = await managementApi.setRetention(days);
			setRetentionDays(res.retention_days);
			setRetentionDraft(String(res.retention_days));
			setSettingsOpen(false);
			toast.success(t('management.retentionSaved'));
			await reload();
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t('common.error'));
		} finally {
			setSavingRetention(false);
		}
	};

	return (
		<div className="flex h-full min-h-0 flex-1 flex-col gap-4 overflow-hidden p-4 md:p-6">
			<Card className="flex min-h-0 flex-1 flex-col overflow-hidden shadow-panel">
				<CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
					<div>
						<CardTitle>{t('management.title')}</CardTitle>
						<CardDescription>
							{t('management.description', { days: retentionDays })}
						</CardDescription>
					</div>
					{isAdmin && (
						<Button
							variant="outline"
							size="sm"
							onClick={() => {
								setRetentionDraft(String(retentionDays));
								setSettingsOpen(true);
							}}
						>
							<Settings2 className="size-3.5" />
							{t('management.retentionSettings')}
						</Button>
					)}
				</CardHeader>
				<CardContent className="flex min-h-0 flex-1 flex-col overflow-hidden">
					<Tabs
						value={tab}
						onValueChange={setTab}
						className="flex min-h-0 flex-1 flex-col"
					>
						<TabsList>
							<TabsTrigger value="active">{t('management.tabActive')}</TabsTrigger>
							<TabsTrigger value="trash">{t('management.tabTrash')}</TabsTrigger>
						</TabsList>

						<TabsContent
							value="active"
							className="mt-4 flex min-h-0 flex-1 flex-col overflow-y-auto data-[state=inactive]:hidden"
						>
							{loading ? (
								<div className="flex justify-center py-12">
									<Loader2 className="size-5 animate-spin text-muted-foreground" />
								</div>
							) : agents.length === 0 ? (
								<p className="py-8 text-center text-sm text-muted-foreground">
									{t('management.emptyActive')}
								</p>
							) : (
								<div className="space-y-2">
									{agents.map((agent) => {
										const open = expanded[agent.id] ?? true;
										return (
											<div
												key={agent.id}
												className="rounded-lg border bg-card"
											>
												<div className="flex items-center gap-2 px-3 py-2">
													<Button
														variant="ghost"
														size="icon-xs"
														onClick={() => toggleExpand(agent.id)}
													>
														{open ? (
															<ChevronDown className="size-3.5" />
														) : (
															<ChevronRight className="size-3.5" />
														)}
													</Button>
													<span className="min-w-0 flex-1 truncate font-medium">
														{agent.name}
													</span>
													<Badge variant="secondary" className="font-mono text-[10px]">
														{agent.sessions.length}
													</Badge>
													<Button
														variant="ghost"
														size="icon-xs"
														className="text-destructive"
														onClick={() => void openDeleteAgent(agent)}
														title={t('common.delete')}
													>
														<Trash2 className="size-3.5" />
													</Button>
												</div>
												{open && (
													<div className="border-t px-3 py-2">
														{agent.sessions.length === 0 ? (
															<p className="px-2 py-2 text-xs text-muted-foreground">
																{t('management.noSessions')}
															</p>
														) : (
															<Table>
																<TableHeader>
																	<TableRow>
																		<TableHead>
																			{t('management.sessionName')}
																		</TableHead>
																		<TableHead>
																			{t('management.createdAt')}
																		</TableHead>
																		<TableHead className="w-16" />
																	</TableRow>
																</TableHeader>
																<TableBody>
																	{agent.sessions.map((session) => (
																		<TableRow key={session.id}>
																			<TableCell className="max-w-[16rem] truncate">
																				{session.name}
																			</TableCell>
																			<TableCell className="font-mono text-xs text-muted-foreground">
																				{formatTs(session.created_at)}
																			</TableCell>
																			<TableCell>
																				<Button
																					variant="ghost"
																					size="icon-xs"
																					className="text-destructive"
																					onClick={() =>
																						setDeleteSession({
																							agentId: agent.id,
																							sessionId: session.id,
																							name: session.name,
																						})
																					}
																				>
																					<Trash2 className="size-3.5" />
																				</Button>
																			</TableCell>
																		</TableRow>
																	))}
																</TableBody>
															</Table>
														)}
													</div>
												)}
											</div>
										);
									})}
								</div>
							)}
						</TabsContent>

						<TabsContent
							value="trash"
							className="mt-4 flex min-h-0 flex-1 flex-col space-y-6 overflow-y-auto data-[state=inactive]:hidden"
						>
							{loading ? (
								<div className="flex justify-center py-12">
									<Loader2 className="size-5 animate-spin text-muted-foreground" />
								</div>
							) : (
								<>
									<section>
										<h3 className="mb-2 text-sm font-medium">
											{t('management.trashAgents')}
										</h3>
										{trashAgents.length === 0 ? (
											<p className="text-sm text-muted-foreground">
												{t('management.emptyTrashAgents')}
											</p>
										) : (
											<Table>
												<TableHeader>
													<TableRow>
														<TableHead>{t('common.name')}</TableHead>
														<TableHead>{t('management.deletedAt')}</TableHead>
														<TableHead>{t('management.purgeAt')}</TableHead>
														<TableHead className="w-24" />
													</TableRow>
												</TableHeader>
												<TableBody>
													{trashAgents.map((item) => (
														<TableRow key={item.id}>
															<TableCell>
																{item.name}
																<span className="ml-2 font-mono text-[10px] text-muted-foreground">
																	{item.session_count}{' '}
																	{t('management.sessions')}
																</span>
															</TableCell>
															<TableCell className="font-mono text-xs">
																{formatTs(item.deleted_at)}
															</TableCell>
															<TableCell className="font-mono text-xs">
																{formatTs(item.purge_at)}
															</TableCell>
															<TableCell>
																<Button
																	variant="outline"
																	size="sm"
																	onClick={async () => {
																		await managementApi.restoreAgent(item.id);
																		toast.success(t('management.restored'));
																		await reload();
																	}}
																>
																	<RotateCcw className="size-3.5" />
																	{t('management.restore')}
																</Button>
															</TableCell>
														</TableRow>
													))}
												</TableBody>
											</Table>
										)}
									</section>

									<section>
										<h3 className="mb-2 text-sm font-medium">
											{t('management.trashSessions')}
										</h3>
										{trashSessions.length === 0 ? (
											<p className="text-sm text-muted-foreground">
												{t('management.emptyTrashSessions')}
											</p>
										) : (
											<Table>
												<TableHeader>
													<TableRow>
														<TableHead>{t('management.sessionName')}</TableHead>
														<TableHead>{t('common.agent')}</TableHead>
														<TableHead>{t('management.purgeAt')}</TableHead>
														<TableHead className="w-24" />
													</TableRow>
												</TableHeader>
												<TableBody>
													{trashSessions.map((item) => (
														<TableRow key={item.id}>
															<TableCell className="max-w-[12rem] truncate">
																{item.name}
															</TableCell>
															<TableCell className="max-w-[10rem] truncate">
																{item.agent_name}
															</TableCell>
															<TableCell className="font-mono text-xs">
																{formatTs(item.purge_at)}
															</TableCell>
															<TableCell>
																<Button
																	variant="outline"
																	size="sm"
																	onClick={async () => {
																		await managementApi.restoreSession(
																			item.id,
																			item.agent_id,
																		);
																		toast.success(t('management.restored'));
																		await reload();
																	}}
																>
																	<RotateCcw className="size-3.5" />
																	{t('management.restore')}
																</Button>
															</TableCell>
														</TableRow>
													))}
												</TableBody>
											</Table>
										)}
									</section>
								</>
							)}
						</TabsContent>
					</Tabs>
				</CardContent>
			</Card>

			<DeleteDialog
				open={deleteAgent !== null}
				onOpenChange={(open) => {
					if (!open) {
						setDeleteAgent(null);
						setDeleteUsers([]);
					}
				}}
				title={t('common.deleteTitle', {
					entity: t('dialog-agent-delete.entity'),
					name: deleteAgent?.name ?? '',
				})}
				description={
					<div className="space-y-2 text-left">
						<p>{t('management.softDeleteHint', { days: retentionDays })}</p>
						{deleteUsers.length > 0 && (
							<div className="rounded-md border bg-muted/40 p-2 text-xs">
								<p className="mb-1 font-medium">
									{t('management.usersUsingAgent')}
								</p>
								<ul className="space-y-0.5 text-muted-foreground">
									{deleteUsers.map((u) => (
										<li key={u.user_id}>
											{u.display_name}
											{u.is_owner ? ` (${t('management.owner')})` : ''}
											{' · '}
											{t('management.sessionCount', {
												count: u.session_count,
											})}
										</li>
									))}
								</ul>
							</div>
						)}
					</div>
				}
				confirmLabel={t('dialog-agent-delete.confirm')}
				onConfirm={async () => {
					if (!deleteAgent) return;
					await managementApi.softDeleteAgent(deleteAgent.id);
					toast.success(t('management.movedToTrash'));
					await reload();
				}}
			/>

			<DeleteDialog
				open={deleteSession !== null}
				onOpenChange={(open) => {
					if (!open) setDeleteSession(null);
				}}
				title={t('common.deleteTitle', {
					entity: t('dialog-session-delete.entity'),
					name: deleteSession?.name ?? '',
				})}
				description={t('management.softDeleteHint', { days: retentionDays })}
				confirmLabel={t('dialog-session-delete.confirm')}
				onConfirm={async () => {
					if (!deleteSession) return;
					await managementApi.softDeleteSession(
						deleteSession.sessionId,
						deleteSession.agentId,
					);
					toast.success(t('management.movedToTrash'));
					await reload();
				}}
			/>

			<Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
				<DialogContent className="max-w-sm">
					<DialogHeader>
						<DialogTitle>{t('management.retentionSettings')}</DialogTitle>
						<DialogDescription>
							{t('management.retentionDescription')}
						</DialogDescription>
					</DialogHeader>
					<FieldGroup>
						<Field>
							<FieldLabel>{t('management.retentionDays')}</FieldLabel>
							<Input
								type="number"
								min={1}
								max={365}
								value={retentionDraft}
								onChange={(e) => setRetentionDraft(e.target.value)}
							/>
						</Field>
					</FieldGroup>
					<DialogFooter>
						<Button variant="ghost" onClick={() => setSettingsOpen(false)}>
							{t('common.cancel')}
						</Button>
						<Button onClick={() => void saveRetention()} disabled={savingRetention}>
							{savingRetention ? (
								<Loader2 className="size-3.5 animate-spin" />
							) : null}
							{t('common.save')}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}
