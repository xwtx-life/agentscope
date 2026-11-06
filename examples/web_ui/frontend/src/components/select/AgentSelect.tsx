import { Check, ChevronDown } from 'lucide-react';

import type { AgentView } from '@/api';
import { getUsername } from '@/api/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useTranslation } from '@/i18n/useI18n.ts';
import { cn } from '@/lib/utils';

interface Props extends Omit<React.ComponentPropsWithoutRef<typeof Button>, 'onChange' | 'value'> {
	agents: AgentView[];
	/** Currently selected agent id, or `null` when none is selected. */
	value?: string | null;
	onChange?: (agentId: string) => void;
	/** Override the trigger label shown when no agent is selected. */
	placeholder?: string;
	className?: string;
}

function ownerLabel(agent: AgentView): string {
	return (agent.owner_name || '').trim() || getUsername().trim() || '—';
}

/**
 * Agent picker used in the chat sidebar. Flat list: each row shows the
 * agent name and a trailing badge — "创建 · {owner}" for the viewer's own
 * agents, "共享 · {owner}" for cross-owner shares — so provenance stays
 * visible without splitting the menu into groups.
 */
export function AgentSelect({ agents, value, onChange, placeholder, className, ...props }: Props) {
	const { t } = useTranslation();
	const selected = agents.find((a) => a.id === value) ?? null;
	const displayLabel = selected
		? selected.data.name
		: (placeholder ?? t('chat.agent.selectPlaceholder'));

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					variant="outline"
					size="sm"
					className={cn('justify-between gap-1 font-normal', className)}
					{...props}
				>
					<span className="truncate">{displayLabel}</span>
					<ChevronDown className="size-3.5 text-muted-foreground" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="min-w-64 max-h-72 overflow-y-auto">
				{agents.length === 0 ? (
					<div className="px-2 py-3 text-center text-sm text-muted-foreground">
						<p className="font-medium">{t('chat.agent.emptyTitle')}</p>
						<p className="text-xs mt-1">{t('chat.agent.emptyDescription')}</p>
					</div>
				) : (
					agents.map((agent) => {
						const isSelected = agent.id === value;
						const creator = ownerLabel(agent);
						const badgeText = agent.editable
							? t('chat.agent.badgeMine', { name: creator })
							: t('chat.agent.badgeShared', { name: creator });
						return (
							<DropdownMenuItem
								key={agent.id}
								onSelect={() => onChange?.(agent.id)}
								className="gap-2"
							>
								<Check
									className={`size-3.5 shrink-0 ${isSelected ? 'opacity-100' : 'opacity-0'}`}
								/>
								<span className="min-w-0 flex-1 truncate">{agent.data.name}</span>
								<Badge
									variant="secondary"
									className="max-w-[9rem] shrink-0 truncate text-[10px] px-1.5 py-0 font-normal"
									title={
										agent.editable
											? undefined
											: t('common.readOnlyTooltip')
									}
								>
									{badgeText}
								</Badge>
							</DropdownMenuItem>
						);
					})
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
