/** Reconnect intent lives on warmupSignals, never in the OAuth state nonce. */
export const OAUTH_CONNECT_INTENT_STORAGE_KEY = 'oauthConnectIntent';

function readPlainRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Recover the reconnect-intent credential id stored on a pending credential, if any. */
export function extractReconnectCredentialIdFromWarmupSignals(
  warmupSignals: unknown,
): string | undefined {
  const intent = readPlainRecord(
    readPlainRecord(warmupSignals)[OAUTH_CONNECT_INTENT_STORAGE_KEY],
  );
  const candidate = intent.reconnectCredentialId;

  return typeof candidate === 'string' && candidate.trim().length > 0
    ? candidate
    : undefined;
}
