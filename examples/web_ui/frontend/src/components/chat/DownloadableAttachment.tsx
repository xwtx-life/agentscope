import type { DataBlock } from '@agentscope-ai/agentscope/message';
import { Download, FileText, FileVideo2, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import {
	Attachment,
	AttachmentAction,
	AttachmentActions,
	AttachmentContent,
	AttachmentDescription,
	AttachmentMedia,
	AttachmentTitle,
	AttachmentTrigger,
} from '@/components/ui/attachment.tsx';
import { useTranslation } from '@/i18n/useI18n';
import {
	attachmentExtension,
	attachmentFileName,
	downloadDataBlock,
	downloadWorkspacePath,
	extensionFromName,
} from '@/lib/download-attachment';

interface DataProps {
	block: DataBlock;
	/** When false, images are preview-only without a download chip action. */
	showDownloadAction?: boolean;
}

interface PathProps {
	path: string;
	agentId: string;
	sessionId: string;
	label?: string;
}

/**
 * Chat attachment chip that downloads a ``DataBlock`` (base64 or URL)
 * when clicked. Images keep their preview; other types show a file icon.
 */
export function DownloadableDataAttachment({ block, showDownloadAction = true }: DataProps) {
	const { t } = useTranslation();
	const [busy, setBusy] = useState(false);
	const dataType = block.source.media_type.split('/')[0];
	if (dataType === 'audio') return null;

	const preview =
		block.source.type === 'url'
			? block.source.url
			: block.source.data
				? `data:${block.source.media_type};base64,${block.source.data}`
				: '';
	const fileName = attachmentFileName(block);
	const ext = attachmentExtension(block).toUpperCase();
	const ready =
		block.source.type === 'url'
			? Boolean(block.source.url)
			: Boolean(block.source.data);

	const handleDownload = async () => {
		if (!ready || busy) return;
		setBusy(true);
		try {
			await downloadDataBlock(block);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : t('messageBubble.downloadFailed'));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Attachment className={ready ? 'cursor-pointer' : undefined}>
			{ready && (
				<AttachmentTrigger
					aria-label={t('messageBubble.downloadAttachment', { name: fileName })}
					disabled={busy}
					onClick={() => void handleDownload()}
				/>
			)}
			{dataType === 'image' && preview ? (
				<AttachmentMedia variant="image">
					<img src={preview} alt={fileName} />
				</AttachmentMedia>
			) : (
				<AttachmentMedia variant="icon">
					{dataType === 'video' ? <FileVideo2 /> : <FileText />}
				</AttachmentMedia>
			)}
			<AttachmentContent>
				<AttachmentTitle>{fileName}</AttachmentTitle>
				<AttachmentDescription>
					{busy ? t('messageBubble.downloading') : ext}
				</AttachmentDescription>
			</AttachmentContent>
			{showDownloadAction && ready && (
				<AttachmentActions>
					<AttachmentAction
						disabled={busy}
						tooltip={t('messageBubble.downloadAttachment', { name: fileName })}
						onClick={(e) => {
							e.stopPropagation();
							void handleDownload();
						}}
					>
						{busy ? <Loader2 className="animate-spin" /> : <Download />}
					</AttachmentAction>
				</AttachmentActions>
			)}
		</Attachment>
	);
}

/**
 * Download a workspace (or host-mounted) path via the signed
 * ``/workspace/files`` endpoint.
 */
export function DownloadablePathAttachment({ path, agentId, sessionId, label }: PathProps) {
	const { t } = useTranslation();
	const [busy, setBusy] = useState(false);
	const fileName =
		label ||
		path
			.replace(/\\/g, '/')
			.split('/')
			.filter(Boolean)
			.pop() ||
		'download';
	const ext = (extensionFromName(fileName) || 'bin').toUpperCase();

	const handleDownload = async () => {
		if (busy) return;
		setBusy(true);
		try {
			await downloadWorkspacePath({ agentId, sessionId, path, fileName });
		} catch (err) {
			toast.error(err instanceof Error ? err.message : t('messageBubble.downloadFailed'));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Attachment className="cursor-pointer">
			<AttachmentTrigger
				aria-label={t('messageBubble.downloadAttachment', { name: fileName })}
				disabled={busy}
				onClick={() => void handleDownload()}
			/>
			<AttachmentMedia variant="icon">
				<FileText />
			</AttachmentMedia>
			<AttachmentContent>
				<AttachmentTitle>{fileName}</AttachmentTitle>
				<AttachmentDescription>
					{busy ? t('messageBubble.downloading') : ext}
				</AttachmentDescription>
			</AttachmentContent>
			<AttachmentActions>
				<AttachmentAction
					disabled={busy}
					tooltip={t('messageBubble.downloadAttachment', { name: fileName })}
					onClick={(e) => {
						e.stopPropagation();
						void handleDownload();
					}}
				>
					{busy ? <Loader2 className="animate-spin" /> : <Download />}
				</AttachmentAction>
			</AttachmentActions>
		</Attachment>
	);
}
