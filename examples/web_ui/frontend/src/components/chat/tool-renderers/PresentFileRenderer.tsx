import {
	getResultText,
	toolArgClass,
	toolLabelClass,
	tryGetFileName,
	tryGetFilePath,
} from './_shared';
import { defaultRenderBody } from './DefaultRenderer';
import type { ToolRenderer } from './types';

/**
 * PresentFile promotes the file onto the assistant message as a chat
 * attachment (same AttachmentGroup as user uploads). The tool card only
 * shows a short confirmation — never the binary payload.
 */
export const PresentFileRenderer: ToolRenderer = {
	getDisplayName: (_call, t) => t('tool.presentFile.name'),

	renderConfirmBody: (call) => (
		<div className="w-full max-w-full overflow-hidden break-words">
			<div className="text-secondary-foreground">{tryGetFilePath(call.input)}</div>
		</div>
	),

	renderHeader: (pair, t) => {
		const fileName = tryGetFileName(pair.call.input);
		return (
			<>
				<span className={toolLabelClass}>{t('tool.presentFile.name')}</span>
				{fileName && <span className={toolArgClass}>{fileName}</span>}
			</>
		);
	},

	renderBody: (pair, t) => {
		if (!pair.result || pair.result.state === 'running') return undefined;
		if (pair.result.state !== 'success') return defaultRenderBody(pair, t);
		const text = getResultText(pair.result);
		if (!text) return undefined;
		return (
			<div className="px-2 py-1 text-xs text-muted-foreground whitespace-pre-wrap break-words">
				{text}
			</div>
		);
	},
};
