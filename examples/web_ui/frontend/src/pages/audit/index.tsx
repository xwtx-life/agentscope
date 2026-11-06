import { Loader2, RefreshCw, Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { toast } from 'sonner';

import { auditApi, type AuditRecord } from '@/api/audit';
import { ApiError } from '@/api/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from '@/components/ui/card';
import { FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select';
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from '@/components/ui/table';
import { useTranslation } from '@/i18n/useI18n';

const PAGE_SIZE = 50;

function formatTs(iso: string): string {
	try {
		return new Date(iso.endsWith('Z') ? iso : `${iso}Z`).toLocaleString();
	} catch {
		return iso;
	}
}

function resultVariant(
	result: string,
): 'default' | 'secondary' | 'destructive' | 'outline' {
	return result === 'success' ? 'secondary' : 'destructive';
}

const TYPE_LABEL_KEYS: Record<string, string> = {
	read: 'audit.typeRead',
	create: 'audit.typeCreate',
	update: 'audit.typeUpdate',
	delete: 'audit.typeDelete',
	login: 'audit.typeLogin',
	other: 'audit.typeOther',
};

export function AuditPage() {
	const { t } = useTranslation();
	const isAdmin = localStorage.getItem('user_role') === 'admin';

	const [loading, setLoading] = useState(true);
	const [items, setItems] = useState<AuditRecord[]>([]);
	const [total, setTotal] = useState(0);
	const [offset, setOffset] = useState(0);
	const [loadError, setLoadError] = useState<string | null>(null);

	const [opType, setOpType] = useState<string>('__all__');
	const [result, setResult] = useState<string>('__all__');
	const [pathPrefix, setPathPrefix] = useState('');
	const [appliedPath, setAppliedPath] = useState('');

	const reload = useCallback(
		async (nextOffset = 0) => {
			setLoading(true);
			setLoadError(null);
			try {
				const res = await auditApi.list({
					offset: nextOffset,
					limit: PAGE_SIZE,
					operation_type: opType === '__all__' ? undefined : opType,
					result: result === '__all__' ? undefined : result,
					path_prefix: appliedPath.trim() || undefined,
				});
				setItems(res.items);
				setTotal(res.total);
				setOffset(res.offset ?? nextOffset);
			} catch (e) {
				const msg =
					e instanceof ApiError && e.status === 404
						? t('audit.apiMissing')
						: e instanceof Error
							? e.message
							: t('common.error');
				setLoadError(msg);
				setItems([]);
				setTotal(0);
				toast.error(msg);
			} finally {
				setLoading(false);
			}
		},
		[appliedPath, opType, result, t],
	);

	useEffect(() => {
		if (isAdmin) void reload(0);
	}, [isAdmin, reload]);

	if (!isAdmin) {
		return <Navigate to="/" replace />;
	}

	const page = Math.floor(offset / PAGE_SIZE) + 1;
	const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

	return (
		<div className="flex h-full min-h-0 flex-1 flex-col gap-4 overflow-hidden p-4 md:p-6">
			<div className="shrink-0">
				<h1 className="text-xl font-semibold">{t('audit.title')}</h1>
				<p className="text-sm text-muted-foreground">{t('audit.description')}</p>
			</div>

			<Card className="flex min-h-0 flex-1 flex-col overflow-hidden shadow-panel">
				<CardHeader className="shrink-0">
					<CardTitle>{t('audit.title')}</CardTitle>
					<CardDescription>{t('audit.description')}</CardDescription>
				</CardHeader>
				<CardContent className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
					<div className="flex shrink-0 flex-wrap items-end gap-2">
						<div className="min-w-[7rem] w-40">
							<FieldLabel>{t('audit.operationType')}</FieldLabel>
							<Select value={opType} onValueChange={setOpType}>
								<SelectTrigger>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="__all__">{t('audit.allTypes')}</SelectItem>
									<SelectItem value="read">{t('audit.typeRead')}</SelectItem>
									<SelectItem value="create">{t('audit.typeCreate')}</SelectItem>
									<SelectItem value="update">{t('audit.typeUpdate')}</SelectItem>
									<SelectItem value="delete">{t('audit.typeDelete')}</SelectItem>
									<SelectItem value="login">{t('audit.typeLogin')}</SelectItem>
									<SelectItem value="other">{t('audit.typeOther')}</SelectItem>
								</SelectContent>
							</Select>
						</div>
						<div className="min-w-[7rem] w-36">
							<FieldLabel>{t('audit.result')}</FieldLabel>
							<Select value={result} onValueChange={setResult}>
								<SelectTrigger>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="__all__">{t('audit.allResults')}</SelectItem>
									<SelectItem value="success">{t('audit.resultSuccess')}</SelectItem>
									<SelectItem value="failure">{t('audit.resultFailure')}</SelectItem>
								</SelectContent>
							</Select>
						</div>
						<div className="min-w-[12rem] flex-1">
							<FieldLabel>{t('audit.pathPrefix')}</FieldLabel>
							<Input
								value={pathPrefix}
								placeholder={t('audit.pathPlaceholder')}
								onChange={(e) => setPathPrefix(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === 'Enter') {
										setAppliedPath(pathPrefix);
									}
								}}
							/>
						</div>
						<Button
							variant="secondary"
							onClick={() => setAppliedPath(pathPrefix)}
						>
							<Search className="size-4" />
							{t('audit.search')}
						</Button>
						<Button variant="outline" onClick={() => void reload(offset)}>
							<RefreshCw className="size-4" />
							{t('audit.refresh')}
						</Button>
					</div>

					{loadError ? (
						<div className="shrink-0 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
							{loadError}
						</div>
					) : null}

					<div className="min-h-0 flex-1 overflow-auto rounded-md border">
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead className="whitespace-nowrap">
										{t('audit.time')}
									</TableHead>
									<TableHead>{t('audit.operator')}</TableHead>
									<TableHead>{t('audit.operationType')}</TableHead>
									<TableHead>{t('audit.operation')}</TableHead>
									<TableHead>{t('audit.result')}</TableHead>
									<TableHead className="text-right">
										{t('audit.statusCode')}
									</TableHead>
									<TableHead className="text-right">
										{t('audit.duration')}
									</TableHead>
									<TableHead>{t('audit.clientIp')}</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{loading ? (
									<TableRow>
										<TableCell colSpan={8} className="h-24 text-center">
											<Loader2 className="mx-auto size-5 animate-spin" />
										</TableCell>
									</TableRow>
								) : items.length === 0 ? (
									<TableRow>
										<TableCell
											colSpan={8}
											className="h-24 text-center text-muted-foreground"
										>
											{loadError ? t('audit.loadFailed') : t('audit.empty')}
										</TableCell>
									</TableRow>
								) : (
									items.map((row) => (
										<TableRow key={row.id}>
											<TableCell className="whitespace-nowrap text-xs">
												{formatTs(row.created_at)}
											</TableCell>
											<TableCell className="max-w-[10rem] truncate text-sm">
												{row.operator_name ||
													row.operator_id ||
													t('audit.anonymous')}
											</TableCell>
											<TableCell>
												<Badge variant="outline">
													{TYPE_LABEL_KEYS[row.operation_type]
														? t(TYPE_LABEL_KEYS[row.operation_type]!)
														: row.operation_type}
												</Badge>
											</TableCell>
											<TableCell className="max-w-[20rem] truncate font-mono text-xs">
												{row.operation}
												{row.detail ? (
													<span className="mt-0.5 block truncate text-destructive">
														{row.detail}
													</span>
												) : null}
											</TableCell>
											<TableCell>
												<Badge variant={resultVariant(row.result)}>
													{row.result === 'success'
														? t('audit.resultSuccess')
														: t('audit.resultFailure')}
												</Badge>
											</TableCell>
											<TableCell className="text-right tabular-nums">
												{row.status_code}
											</TableCell>
											<TableCell className="text-right tabular-nums text-muted-foreground">
												{row.duration_ms != null
													? `${row.duration_ms}ms`
													: '—'}
											</TableCell>
											<TableCell className="font-mono text-xs text-muted-foreground">
												{row.client_ip || '—'}
											</TableCell>
										</TableRow>
									))
								)}
							</TableBody>
						</Table>
					</div>

					<div className="flex shrink-0 items-center justify-between text-sm text-muted-foreground">
						<span>
							{t('audit.total', { count: total })} ·{' '}
							{t('audit.page', { page, pageCount })}
						</span>
						<div className="flex gap-2">
							<Button
								variant="outline"
								size="sm"
								disabled={loading || offset <= 0}
								onClick={() => void reload(Math.max(0, offset - PAGE_SIZE))}
							>
								{t('audit.prev')}
							</Button>
							<Button
								variant="outline"
								size="sm"
								disabled={loading || offset + PAGE_SIZE >= total}
								onClick={() => void reload(offset + PAGE_SIZE)}
							>
								{t('audit.next')}
							</Button>
						</div>
					</div>
				</CardContent>
			</Card>
		</div>
	);
}
