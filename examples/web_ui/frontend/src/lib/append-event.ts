import { EventType } from '@agentscope-ai/agentscope/event';
import type { AgentEvent } from '@agentscope-ai/agentscope/event';
import { appendEvent as sdkAppendEvent } from '@agentscope-ai/agentscope/message';
import type { DataBlock, Msg, ToolResultBlock } from '@agentscope-ai/agentscope/message';

/**
 * Wrap SDK ``appendEvent`` so live SSE rebuilds keep ``DataBlock.name``.
 *
 * SDK 0.0.15 drops ``name`` on ``DATA_BLOCK_START`` / ``TOOL_RESULT_DATA_DELTA``,
 * which makes downloads fall back to ``attachment.bin`` until the page is
 * refreshed from persisted history (where names are stored correctly).
 */
export function appendEvent(msg: Msg, event: AgentEvent): Msg {
	sdkAppendEvent(msg, event);

	if (event.type === EventType.DATA_BLOCK_START) {
		const e = event as AgentEvent & {
			block_id: string;
			name?: string | null;
		};
		const name = e.name?.trim();
		if (name) {
			const block = msg.content.find(
				(b): b is DataBlock => b.type === 'data' && b.id === e.block_id,
			);
			if (block) block.name = name;
		}
		return msg;
	}

	if (event.type === EventType.TOOL_RESULT_DATA_DELTA) {
		const e = event as AgentEvent & {
			tool_call_id: string;
			block_id?: string;
			name?: string | null;
		};
		const name = e.name?.trim();
		if (!name) return msg;

		const tr = msg.content.find(
			(b): b is ToolResultBlock =>
				b.type === 'tool_result' && b.id === e.tool_call_id,
		);
		if (!tr || !Array.isArray(tr.output)) return msg;

		const block = e.block_id
			? tr.output.find(
					(b): b is DataBlock => b.type === 'data' && b.id === e.block_id,
				)
			: [...tr.output]
					.reverse()
					.find((b): b is DataBlock => b.type === 'data');
		if (block) block.name = name;
	}

	return msg;
}
