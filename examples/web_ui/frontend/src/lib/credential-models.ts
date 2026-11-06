import type { CredentialView } from '@/api';

/**
 * Never expose provider built-in catalogues in the UI.
 * Users add real model ids (and parameters) manually / via custom models.
 *
 * Previously only third-party OpenAI / DeepSeek gateways were manual-only;
 * every credential channel is now manual-only.
 */
export function credentialUsesManualModels(_credential: CredentialView): boolean {
	return true;
}
