/**
 * Runtime polyfills for older Chromium (e.g. Chrome 106).
 *
 * Must be imported first in ``main.tsx`` so every module sees them:
 * - ``AbortSignal.any`` (Chrome 116+) is used by the API client when a
 *   request has both a caller signal and a timeout.
 * - ``AbortSignal.timeout`` (Chrome 103+) is polyfilled defensively.
 * - ``URL.canParse`` (Chrome 120+) is used by DOMPurify.
 */

type AbortSignalStatic = typeof AbortSignal & {
	any?: (signals: AbortSignal[]) => AbortSignal;
	timeout?: (milliseconds: number) => AbortSignal;
};

const AbortSignalCtor = AbortSignal as AbortSignalStatic;

if (typeof AbortSignalCtor.timeout !== 'function') {
	AbortSignalCtor.timeout = (milliseconds: number): AbortSignal => {
		const controller = new AbortController();
		window.setTimeout(() => {
			controller.abort(
				new DOMException('The operation was aborted due to timeout.', 'TimeoutError'),
			);
		}, milliseconds);
		return controller.signal;
	};
}

if (typeof AbortSignalCtor.any !== 'function') {
	AbortSignalCtor.any = (signals: AbortSignal[]): AbortSignal => {
		const controller = new AbortController();
		const inputs = Array.from(signals);
		for (const signal of inputs) {
			if (signal.aborted) {
				controller.abort(signal.reason);
				return controller.signal;
			}
		}
		const cleanup = () => {
			for (const signal of inputs) {
				signal.removeEventListener('abort', onAbort);
			}
		};
		const onAbort = (event: Event) => {
			cleanup();
			const signal = event.target as AbortSignal;
			controller.abort(signal.reason);
		};
		for (const signal of inputs) {
			signal.addEventListener('abort', onAbort, { once: true });
		}
		return controller.signal;
	};
}

type URLStatic = typeof URL & {
	canParse?: (url: string, base?: string) => boolean;
};

const URLCtor = URL as URLStatic;
if (typeof URLCtor.canParse !== 'function') {
	URLCtor.canParse = (url: string, base?: string): boolean => {
		try {
			new URL(url, base);
			return true;
		} catch {
			return false;
		}
	};
}
