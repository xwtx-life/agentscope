import type { ContentBlock, TextBlock } from '@agentscope-ai/agentscope/message';
import {
	AudioLines,
	Paperclip,
	Loader2,
	Square,
	type LucideIcon,
	XIcon,
	FileText,
	ArrowUp,
} from 'lucide-react';
import mime from 'mime';
import React, {
	useState,
	useRef,
	useMemo,
	useCallback,
	useLayoutEffect,
	type KeyboardEvent,
	useImperativeHandle,
	forwardRef,
} from 'react';

import { Button } from '../ui/button';
import { Kbd } from '../ui/kbd';
import {
	Attachment,
	AttachmentAction,
	AttachmentActions,
	AttachmentContent,
	AttachmentDescription,
	AttachmentGroup,
	AttachmentMedia,
	AttachmentTitle,
} from '@/components/ui/attachment.tsx';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { ReplyPhase } from '@/hooks/useMessages';
import { useTranslation } from '@/i18n/useI18n.ts';
import type { RealtimeConnectionState } from '@/lib/browserWebRTCTransport';
import { cn } from '@/lib/utils';

/**
 * Represents a file that has been selected and processed (or is being processed).
 */
interface ProcessedFile {
	/** Original file name for display */
	name: string;
	/** Processing status */
	status: 'processing' | 'done';
	/** The resulting ContentBlock after processing (available when status === 'done') */
	block: ContentBlock | null;
}

interface TextInputProps {
	onSend: (blocks: ContentBlock[]) => void;
	placeholder?: string;
	autoComplete?: (input: string) => string | null;
	disabled?: boolean;
	className?: string;
	/**
	 * Attachment availability only — the file picker always opens as
	 * "all files" (no ``accept`` filter) so the OS dialog is not stuck on
	 * a custom MIME list. Drag-and-drop onto the composer uses the same
	 * rule.
	 *
	 * When undefined → attachments enabled.
	 * When empty array [] → attachment button / drop target disabled.
	 */
	allowedInputTypes?: string[];
	/**
	 * Called immediately when a file is selected (at attach time, NOT at send time).
	 * Should resolve to a ContentBlock to include in the message, or null to skip the file.
	 * Runs concurrently for all selected files; the UI shows a loading state per file while processing.
	 */
	fileProcessor: (file: File) => Promise<ContentBlock | null>;
	/**
	 * The current reply lifecycle phase from ``useMessages``. Drives the
	 * primary action button when realtime voice is inactive:
	 *   - ``idle`` — Send (enabled when there is content to send)
	 *   - ``streaming`` — Stop (click to interrupt)
	 *   - ``interrupting`` — Stop (disabled while the interrupt is in flight)
	 */
	phase?: ReplyPhase;
	onInterrupt?: () => void;
	/** Current browser realtime voice connection state. */
	voiceState?: RealtimeConnectionState;
	/** Starts or stops the browser realtime voice connection. */
	onVoiceToggle?: () => void;
	/** Prevents voice start when no realtime model is configured. */
	voiceDisabled?: boolean;
	/**
	 * Content rendered directly above the input pill, inside the outer
	 * wrapper that {@link className} styles (e.g. the working directory
	 * and git status).
	 *
	 * The pill keeps all four of its corners, so the two only read as one
	 * surface if the caller gives that wrapper a background and a radius
	 * concentric with the pill's — outer radius = 28px + the wrapper's
	 * padding. Anything less and the pill's top corners cut into the
	 * header's edges.
	 */
	headerSlot?: React.ReactNode;
}

export interface TextInputRef {
	focus: () => void;
}

/** One line box of textarea text: ``text-sm`` (14px) at a 1.5 line-height. */
const LINE_HEIGHT_PX = 21;
/** Height of the input in its collapsed, single-line state. */
const COLLAPSED_HEIGHT_PX = 52;
/**
 * Padding rather than height: a textarea top-aligns its text, so forcing the
 * height would leave dead space under the caret instead of centring the line.
 */
const TEXTAREA_PADDING_Y_PX = (COLLAPSED_HEIGHT_PX - LINE_HEIGHT_PX) / 2;
/** Growth stops after six lines of text; the textarea scrolls beyond that. */
const MAX_HEIGHT_PX = LINE_HEIGHT_PX * 6 + TEXTAREA_PADDING_Y_PX * 2;
/** Horizontal padding of the textarea, mirrored by the overlay and the ghost. */
const TEXTAREA_PADDING_X_PX = 12;

/**
 * A text input component with file attachment support and autocomplete functionality.
 *
 * @param root0 - The component props.
 * @param root0.onSend - Callback function to handle sending content blocks.
 * @param root0.placeholder - Placeholder text for the input field.
 * @param root0.autoComplete - Function to provide autocomplete suggestions.
 * @param root0.disabled - Whether the input is disabled.
 * @param root0.className - Additional CSS classes for styling.
 * @returns A TextInput component.
 */
export const TextInput = forwardRef<TextInputRef, TextInputProps>(
	(
		{
			onSend,
			placeholder,
			autoComplete,
			disabled = false,
			className,
			allowedInputTypes,
			fileProcessor,
			phase = 'idle',
			onInterrupt,
			voiceState = 'idle',
			onVoiceToggle,
			voiceDisabled = false,
			headerSlot,
		},
		ref,
	) => {
		const { t } = useTranslation();
		const defaultPlaceholder = placeholder || t('chat.inputPlaceholder');
		const [value, setValue] = useState('');
		const [files, setFiles] = useState<ProcessedFile[]>([]);
		const [isFocused, setIsFocused] = useState(false);
		const [dragOver, setDragOver] = useState(false);
		const textareaRef = useRef<HTMLTextAreaElement>(null);
		const fileInputRef = useRef<HTMLInputElement>(null);
		const measureRef = useRef<HTMLSpanElement>(null);
		const dragDepthRef = useRef(0);
		/** ``true`` — textarea takes the full width, buttons drop to their own row. */
		const [isStacked, setIsStacked] = useState(false);

		// Attachment button / drop target off when the model explicitly accepts no files.
		const attachDisabled =
			disabled || (allowedInputTypes !== undefined && allowedInputTypes.length === 0);

		// Whether any file is still being processed (block send until all done)
		const hasProcessing = files.some((f) => f.status === 'processing');

		// A finished attachment is content on its own: the composer can send it
		// without any text, and the file processor already built the DataBlock.
		const hasReadyAttachment = files.some((f) => f.status === 'done' && f.block !== null);

		// Something to send: either text or a processed attachment.
		const hasContent = value.trim().length > 0 || hasReadyAttachment;

		useImperativeHandle(ref, () => ({
			focus: () => textareaRef.current?.focus(),
		}));

		// Grow the textarea with its content. The ``auto`` reset is what lets it
		// shrink again — ``scrollHeight`` never reports less than the current height.
		useLayoutEffect(() => {
			const textarea = textareaRef.current;
			if (!textarea) return;
			textarea.style.height = 'auto';
			textarea.style.height = `${textarea.scrollHeight}px`;
			// Stacking widens the textarea, so the line count has to be redone.
		}, [value, isStacked]);

		// Measured on the ghost, not the textarea: stacking widens the textarea, so
		// measuring it would flip-flop (wraps → stack → fits → unstack → wraps).
		useLayoutEffect(() => {
			const ghost = measureRef.current;
			if (!ghost) return;
			setIsStacked(ghost.scrollHeight > LINE_HEIGHT_PX);
		}, [value]);

		// Calculate autocomplete suggestion using useMemo
		const suggestion = useMemo(() => {
			if (autoComplete && value && isFocused) {
				const result = autoComplete(value);
				// Only return the part after the cursor
				if (result && result.startsWith(value)) {
					return result.substring(value.length);
				}
				return result || '';
			}
			return '';
		}, [value, autoComplete, isFocused]);

		const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
			// Tab key to select autocomplete
			if (e.key === 'Tab' && suggestion) {
				e.preventDefault();
				setValue(value + suggestion);
				return;
			}

			// Enter to send message, Shift+Enter for new line
			if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
				e.preventDefault();
				handleSend();
			}
		};

		const handleSend = () => {
			// ``phase`` is guarded here rather than only on the button, since Enter
			// calls this directly and would otherwise send during a running reply.
			if (phase !== 'idle' || !hasContent || disabled || hasProcessing) return;

			const blocks: ContentBlock[] = [];

			// Add text block
			if (value.trim()) {
				const textBlock: TextBlock = {
					id: crypto.randomUUID(),
					type: 'text',
					text: value.trim(),
					created_at: new Date().toISOString(),
					finished_at: new Date().toISOString(),
				};
				blocks.push(textBlock);
			}

			// Add processed file blocks (skip errored ones)
			files.forEach((f) => {
				if (f.status === 'done' && f.block) {
					blocks.push(f.block);
				}
			});

			onSend?.(blocks);
			setValue('');
			setFiles([]);
		};

		/**
		 * Primary action configuration derived from realtime voice, reply,
		 * and text input state. One struct keeps the JSX branch-free.
		 */
		const actionButton: {
			icon: LucideIcon;
			tooltip: string;
			disabled: boolean;
			variant: 'default' | 'ghost';
			onClick: (() => void) | undefined;
		} = (() => {
			if (voiceState === 'connecting') {
				return {
					icon: Loader2,
					tooltip: t('realtime.stop'),
					disabled: false,
					variant: 'default',
					onClick: onVoiceToggle,
				};
			}
			if (voiceState === 'active') {
				return {
					icon: Square,
					tooltip: t('realtime.stop'),
					disabled: false,
					variant: 'default',
					onClick: onVoiceToggle,
				};
			}
			if (phase === 'streaming') {
				return {
					icon: Square,
					tooltip: t('textInput.stop'),
					disabled: false,
					variant: 'default',
					onClick: onInterrupt,
				};
			}
			if (phase === 'interrupting') {
				return {
					icon: Square,
					tooltip: t('textInput.stopping'),
					disabled: true,
					variant: 'default',
					onClick: onInterrupt,
				};
			}
			if (hasContent) {
				return {
					icon: ArrowUp,
					tooltip: t('textInput.send'),
					disabled: disabled || hasProcessing,
					variant: 'default',
					onClick: handleSend,
				};
			}
			return {
				icon: AudioLines,
				tooltip: voiceDisabled ? t('realtime.selectFirst') : t('realtime.start'),
				disabled: voiceDisabled,
				variant: 'ghost',
				onClick: onVoiceToggle,
			};
		})();

		const enqueueFiles = useCallback(
			(incoming: FileList | File[]) => {
				if (attachDisabled) return;
				const selected = Array.from(incoming);
				if (selected.length === 0) return;

				selected.forEach((file) => {
					const placeholder: ProcessedFile = {
						name: file.name,
						status: 'processing',
						block: null,
					};

					setFiles((prev) => [...prev, placeholder]);

					fileProcessor(file)
						.then((block) => {
							setFiles(
								(prev) =>
									prev
										.map((f) =>
											f.name === file.name && f.status === 'processing'
												? block
													? { ...f, status: 'done', block }
													: null
												: f,
										)
										.filter(Boolean) as ProcessedFile[],
							);
						})
						.catch(() => {
							// Caller is responsible for error notification (e.g. toast).
							setFiles((prev) =>
								prev.filter(
									(f) => !(f.name === file.name && f.status === 'processing'),
								),
							);
						});
				});
			},
			[attachDisabled, fileProcessor],
		);

		const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
			if (!e.target.files) return;
			enqueueFiles(e.target.files);
			// Reset so the same file can be re-selected
			e.target.value = '';
		};

		const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
			e.preventDefault();
			e.stopPropagation();
			if (attachDisabled) return;
			if (![...e.dataTransfer.types].includes('Files')) return;
			dragDepthRef.current += 1;
			setDragOver(true);
		};

		const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
			e.preventDefault();
			e.stopPropagation();
			if (attachDisabled) return;
			e.dataTransfer.dropEffect = 'copy';
		};

		const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
			e.preventDefault();
			e.stopPropagation();
			dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
			if (dragDepthRef.current === 0) setDragOver(false);
		};

		const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
			e.preventDefault();
			e.stopPropagation();
			dragDepthRef.current = 0;
			setDragOver(false);
			if (attachDisabled) return;
			if (e.dataTransfer.files?.length) enqueueFiles(e.dataTransfer.files);
		};

		return (
			<div className={cn('flex flex-col', className)}>
				{headerSlot}
				<div
					id="tour-chat-input"
					className={cn(
						'relative flex w-full flex-col rounded-[28px] border bg-background px-2 transition-colors',
						dragOver && 'border-primary bg-primary/5',
					)}
					data-tour="chat-input"
					onDragEnter={handleDragEnter}
					onDragOver={handleDragOver}
					onDragLeave={handleDragLeave}
					onDrop={handleDrop}
				>
					{dragOver && (
						<div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[28px] bg-background/80 text-sm text-muted-foreground">
							{t('textInput.dropHint')}
						</div>
					)}
					{files.length > 0 && (
						<AttachmentGroup className={'w-full max-w-full px-1 mt-1'}>
							{files.map((file, index) => {
								const isImage =
									file.block &&
									file.block.type === 'data' &&
									file.block.source.media_type.startsWith('image/');
								let data: undefined | string;
								if (file.block && file.block.type === 'data') {
									const block = file.block;
									data =
										block.source.type === 'url'
											? block.source.url
											: `data:${block.source.media_type};base64,${block.source.data}`;
								}

								return (
									<Attachment>
										<AttachmentMedia variant={isImage ? 'image' : 'icon'}>
											{file.status === 'processing' ? (
												<Loader2 className="size-3 shrink-0 animate-spin" />
											) : isImage ? (
												<img src={data} alt={file.name} />
											) : (
												<FileText className="size-3" />
											)}
										</AttachmentMedia>
										<AttachmentContent>
											<AttachmentTitle>{file.name}</AttachmentTitle>
											<AttachmentDescription>
												{file.status === 'processing'
													? t('common.uploading')
													: (
															mime.getExtension(
																mime.getType(file.name) || 'bin',
															) || 'bin'
														).toUpperCase()}
											</AttachmentDescription>
										</AttachmentContent>
										<AttachmentActions>
											<AttachmentAction
												onClick={() =>
													setFiles(files.filter((_, i) => i !== index))
												}
											>
												<XIcon />
											</AttachmentAction>
										</AttachmentActions>
									</Attachment>
								);
							})}
						</AttachmentGroup>
					)}

					{/* ``items-end`` in both layouts: the buttons are then already at the
					    bottom before stacking moves them there, so nothing jumps. */}
					<div className="relative flex flex-wrap items-end justify-end">
						{/* Ghost row, always laid out side-by-side, so the width it hands
						    the text is the narrow one whichever layout is on screen. */}
						<div
							aria-hidden
							className="pointer-events-none invisible absolute inset-x-0 top-0 flex h-0 items-start overflow-hidden"
						>
							<div className="min-w-0 flex-1">
								{/* Padding-x and line-height decide where text wraps, so they
								    match the textarea; padding-y is left off on purpose. */}
								<span
									ref={measureRef}
									className="block text-sm"
									style={{
										paddingLeft: `${TEXTAREA_PADDING_X_PX}px`,
										paddingRight: `${TEXTAREA_PADDING_X_PX}px`,
										lineHeight: `${LINE_HEIGHT_PX}px`,
										whiteSpace: 'pre-wrap',
										wordWrap: 'break-word',
									}}
								>
									{value}
								</span>
							</div>
							{/* Stands in for the button cluster below — keep the count, the
							    gap and the ``size-9`` footprint in step with it. */}
							<div className="flex shrink-0 gap-2">
								<div className="size-9" />
								<div className="size-9" />
							</div>
						</div>

						{/* ``min-w-0`` lets the textarea shrink instead of pushing the
						    buttons out of the row once the text gets long. */}
						<div
							className={cn('relative min-w-0', isStacked ? 'basis-full' : 'flex-1')}
						>
							{/* ``block`` — inline-block would sit on the text baseline and
							    leave a descender gap that makes the wrapper taller. */}
							<textarea
								ref={textareaRef}
								value={value}
								onChange={(e) => setValue(e.target.value)}
								onKeyDown={handleKeyDown}
								onFocus={() => setIsFocused(true)}
								onBlur={() => setIsFocused(false)}
								placeholder={defaultPlaceholder}
								disabled={disabled}
								rows={1}
								className="block w-full resize-none rounded-md border-0 bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
								style={{
									minHeight: `${COLLAPSED_HEIGHT_PX}px`,
									maxHeight: `${MAX_HEIGHT_PX}px`,
									lineHeight: `${LINE_HEIGHT_PX}px`,
									paddingTop: `${TEXTAREA_PADDING_Y_PX}px`,
									paddingBottom: `${TEXTAREA_PADDING_Y_PX}px`,
									overflowY: 'auto',
								}}
								autoFocus={true}
							/>

							{/* Autocomplete overlay — its padding and line-height mirror the
							    textarea's, or the suggestion drifts off the real text. */}
							{suggestion && isFocused && (
								<div
									className="pointer-events-none absolute left-0 top-0 px-3 text-sm"
									style={{
										lineHeight: `${LINE_HEIGHT_PX}px`,
										paddingTop: `${TEXTAREA_PADDING_Y_PX}px`,
										paddingBottom: `${TEXTAREA_PADDING_Y_PX}px`,
										whiteSpace: 'pre-wrap',
										wordWrap: 'break-word',
									}}
								>
									{/* Invisible input text */}
									<span className="invisible">{value}</span>
									{/* Suggestion text */}
									<span className="text-muted-foreground">{suggestion}</span>
									{/* Tab hint */}
									<span className="ml-2 text-xs text-muted-foreground/60">
										<Kbd>Tab</Kbd> {t('textInput.toComplete')}
									</span>
								</div>
							)}
						</div>

						{/* Collapsed-height box centring the buttons, so a single line still
						    reads as centred while the row bottom-aligns them. */}
						<div
							className="flex shrink-0 items-center gap-2"
							style={{ height: `${COLLAPSED_HEIGHT_PX}px` }}
						>
							{/* Attachment button */}
							<Tooltip>
								<TooltipTrigger asChild>
									<Button
										type="button"
										variant="ghost"
										size="icon-lg"
										onClick={() => fileInputRef.current?.click()}
										disabled={attachDisabled}
										className="shrink-0 rounded-full"
									>
										<Paperclip className="size-4" />
									</Button>
								</TooltipTrigger>
								<TooltipContent>
									{attachDisabled && allowedInputTypes?.length === 0
										? t('textInput.attachNotSupported')
										: t('textInput.attach')}
								</TooltipContent>
							</Tooltip>

							{/* Voice / Send / Stop — driven by ``actionButton`` config */}
							<Tooltip>
								<TooltipTrigger asChild>
									<Button
										type="button"
										variant={actionButton.variant}
										onClick={actionButton.onClick}
										disabled={actionButton.disabled}
										size="icon-lg"
										className={cn(
											'relative shrink-0 rounded-full transition-colors',
											voiceState === 'active' &&
												'before:absolute before:inset-[-4px] before:rounded-full before:border before:border-primary/30 before:animate-pulse',
										)}
									>
										<actionButton.icon
											className={cn(
												'h-4 w-4',
												voiceState === 'connecting' && 'animate-spin',
											)}
										/>
									</Button>
								</TooltipTrigger>
								<TooltipContent>{actionButton.tooltip}</TooltipContent>
							</Tooltip>

							{/* Hidden file input — no ``accept`` so the OS dialog
							    defaults to "All files" instead of a custom filter. */}
							<input
								ref={fileInputRef}
								type="file"
								multiple
								onChange={handleFileSelect}
								className="hidden"
							/>
						</div>
					</div>
				</div>
			</div>
		);
	},
);

TextInput.displayName = 'TextInput';
