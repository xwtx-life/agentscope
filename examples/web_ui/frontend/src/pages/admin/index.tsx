import { Loader2, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { toast } from 'sonner';

import { departmentApi, type Department } from '@/api';
import { Button } from '@/components/ui/button.tsx';
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from '@/components/ui/card.tsx';
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@/components/ui/dialog.tsx';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field.tsx';
import { Input } from '@/components/ui/input.tsx';
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from '@/components/ui/table.tsx';
import { useTranslation } from '@/i18n/useI18n.ts';

const emptyForm = {
	name: '',
	description: '',
};

export function AdminPage() {
	const { t } = useTranslation();
	const isAdmin = localStorage.getItem('user_role') === 'admin';
	const [departments, setDepartments] = useState<Department[]>([]);
	const [loading, setLoading] = useState(true);
	const [filterName, setFilterName] = useState('');
	const [appliedName, setAppliedName] = useState('');
	const [createOpen, setCreateOpen] = useState(false);
	const [editing, setEditing] = useState<Department | null>(null);
	const [form, setForm] = useState(emptyForm);
	const [saving, setSaving] = useState(false);
	const [page, setPage] = useState(1);
	const PAGE_SIZE = 20;

	const reload = useCallback(async () => {
		setLoading(true);
		try {
			setDepartments(await departmentApi.list());
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t('common.error'));
		} finally {
			setLoading(false);
		}
	}, [t]);

	useEffect(() => {
		if (isAdmin) void reload();
	}, [reload, isAdmin]);

	const filtered = useMemo(() => {
		const keyword = appliedName.trim().toLowerCase();
		if (!keyword) return departments;
		return departments.filter(
			(d) =>
				d.name.toLowerCase().includes(keyword) ||
				(d.description || '').toLowerCase().includes(keyword),
		);
	}, [departments, appliedName]);

	const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
	const safePage = Math.min(page, pageCount);
	const paged = useMemo(() => {
		const start = (safePage - 1) * PAGE_SIZE;
		return filtered.slice(start, start + PAGE_SIZE);
	}, [filtered, safePage, PAGE_SIZE]);

	if (!isAdmin) {
		return <Navigate to="/" replace />;
	}

	const applySearch = (e: React.FormEvent) => {
		e.preventDefault();
		setAppliedName(filterName);
		setPage(1);
	};

	const resetSearch = () => {
		setFilterName('');
		setAppliedName('');
		setPage(1);
	};

	const openCreate = () => {
		setEditing(null);
		setForm(emptyForm);
		setCreateOpen(true);
	};

	const openEdit = (d: Department) => {
		setEditing(d);
		setForm({
			name: d.name,
			description: d.description || '',
		});
		setCreateOpen(true);
	};

	const saveDepartment = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!form.name.trim()) return;
		setSaving(true);
		try {
			if (editing) {
				await departmentApi.update(editing.id, {
					name: form.name.trim(),
					description: form.description.trim() || null,
				});
			} else {
				await departmentApi.create({
					name: form.name.trim(),
					description: form.description.trim() || null,
				});
			}
			setCreateOpen(false);
			setEditing(null);
			setForm(emptyForm);
			await reload();
			toast.success(t('admin.saved'));
		} catch (err) {
			toast.error(err instanceof Error ? err.message : t('common.error'));
		} finally {
			setSaving(false);
		}
	};

	const removeDepartment = async (d: Department) => {
		if (!window.confirm(t('admin.deleteDepartmentConfirm', { name: d.name }))) {
			return;
		}
		try {
			await departmentApi.remove(d.id);
			await reload();
			toast.success(t('admin.departmentDeleted'));
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t('common.error'));
		}
	};

	if (loading) {
		return (
			<div className="flex h-full items-center justify-center gap-2 text-muted-foreground">
				<Loader2 className="size-4 animate-spin" />
				{t('common.loading')}
			</div>
		);
	}

	return (
		<div className="flex h-full min-h-0 flex-1 flex-col gap-4 overflow-hidden p-4 md:p-6">
			<div className="shrink-0">
				<h1 className="text-xl font-semibold">{t('admin.title')}</h1>
				<p className="text-sm text-muted-foreground">{t('admin.description')}</p>
			</div>

			<Card className="flex min-h-0 flex-1 flex-col overflow-hidden shadow-panel">
				<CardHeader className="shrink-0">
					<CardTitle>{t('admin.departments')}</CardTitle>
					<CardDescription>{t('admin.departmentsHint')}</CardDescription>
				</CardHeader>
				<CardContent className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
					<form onSubmit={applySearch} className="shrink-0 space-y-3">
						<div className="flex flex-wrap items-end gap-2">
							<div className="min-w-[12rem] flex-1">
								<FieldLabel htmlFor="dept-search-name">
									{t('common.name')}
								</FieldLabel>
								<Input
									id="dept-search-name"
									value={filterName}
									placeholder={t('admin.searchNamePlaceholder')}
									onChange={(e) => setFilterName(e.target.value)}
									autoComplete="off"
								/>
							</div>
							<Button type="submit" variant="secondary">
								<Search className="size-3.5" />
								{t('admin.search')}
							</Button>
							<Button type="button" variant="outline" onClick={resetSearch}>
								{t('admin.reset')}
							</Button>
						</div>
					</form>

					<div className="shrink-0">
						<Button type="button" onClick={openCreate}>
							<Plus className="size-3.5" />
							{t('common.create')}
						</Button>
					</div>

					<div className="min-h-0 flex-1 overflow-auto rounded-md border">
						{filtered.length === 0 ? (
							<p className="p-6 text-center text-sm text-muted-foreground">
								{t('common.noData')}
							</p>
						) : (
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>{t('common.name')}</TableHead>
										<TableHead>{t('admin.descriptionField')}</TableHead>
										<TableHead className="w-24" />
									</TableRow>
								</TableHeader>
								<TableBody>
									{paged.map((d) => (
										<TableRow key={d.id}>
											<TableCell>{d.name}</TableCell>
											<TableCell className="text-muted-foreground">
												{d.description || '—'}
											</TableCell>
											<TableCell>
												<div className="flex items-center gap-1">
													<Button
														variant="ghost"
														size="icon"
														title={t('common.edit')}
														onClick={() => openEdit(d)}
													>
														<Pencil className="size-3.5" />
													</Button>
													<Button
														variant="ghost"
														size="icon"
														title={t('common.delete')}
														onClick={() => void removeDepartment(d)}
													>
														<Trash2 className="size-3.5" />
													</Button>
												</div>
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						)}
					</div>

					<div className="flex shrink-0 items-center justify-between text-sm text-muted-foreground">
						<span>
							{t('common.totalCount', { count: filtered.length })} ·{' '}
							{t('common.pageInfo', { page: safePage, pageCount })}
						</span>
						<div className="flex gap-2">
							<Button
								variant="outline"
								size="sm"
								disabled={safePage <= 1}
								onClick={() => setPage((p) => Math.max(1, p - 1))}
							>
								{t('common.prevPage')}
							</Button>
							<Button
								variant="outline"
								size="sm"
								disabled={safePage >= pageCount}
								onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
							>
								{t('common.nextPage')}
							</Button>
						</div>
					</div>
				</CardContent>
			</Card>

			<Dialog
				open={createOpen}
				onOpenChange={(open) => {
					setCreateOpen(open);
					if (!open) {
						setEditing(null);
						setForm(emptyForm);
					}
				}}
			>
				<DialogContent className="!w-[420px] !max-w-[420px]">
					<form onSubmit={(e) => void saveDepartment(e)}>
						<DialogHeader>
							<DialogTitle>
								{editing ? t('admin.editDepartment') : t('admin.createDepartment')}
							</DialogTitle>
							<DialogDescription>
								{t('admin.createDepartmentDescription')}
							</DialogDescription>
						</DialogHeader>
						<FieldGroup className="py-2">
							<Field>
								<FieldLabel htmlFor="dept-form-name">{t('common.name')}</FieldLabel>
								<Input
									id="dept-form-name"
									value={form.name}
									onChange={(e) =>
										setForm((f) => ({ ...f, name: e.target.value }))
									}
									required
									autoFocus
								/>
							</Field>
							<Field>
								<FieldLabel htmlFor="dept-form-desc">
									{t('admin.descriptionField')}
								</FieldLabel>
								<Input
									id="dept-form-desc"
									value={form.description}
									onChange={(e) =>
										setForm((f) => ({ ...f, description: e.target.value }))
									}
								/>
							</Field>
						</FieldGroup>
						<DialogFooter>
							<Button
								type="button"
								variant="outline"
								onClick={() => setCreateOpen(false)}
								disabled={saving}
							>
								{t('common.cancel')}
							</Button>
							<Button type="submit" disabled={saving || !form.name.trim()}>
								{saving ? t('common.saving') : t('common.save')}
							</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
		</div>
	);
}
