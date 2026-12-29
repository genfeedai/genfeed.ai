export const CREDIT_PROVIDER_NAMES = {
  replicate: 'Replicate',
  fal: 'fal.ai',
  twitter: 'X',
  crun: 'Crun',
  openrouter: 'OpenRouter',
  apify: 'Apify',
  heygen: 'HeyGen',
  higgsfield: 'Higgsfield',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  hedra: 'Hedra',
} as const;
export type CreditProvider = keyof typeof CREDIT_PROVIDER_NAMES;

/** Providers depend only on this token, never the outbox's dependency graph. */
export abstract class ProviderCreditReporter {
  abstract refused(provider: CreditProvider): void;
  abstract recovered(provider: CreditProvider, startedAt?: number): void;
  abstract llmFailure(provider: 'openai' | 'anthropic', error: unknown): void;
}

/** Capture ordering before an SDK starts a stream whose acceptance is only
 * known when it finishes. The callback never reports customer credentials. */
export function deferredStreamRecovery(
  reporter: ProviderCreditReporter | undefined,
  provider: CreditProvider,
  apiKeyOverride?: string,
) {
  const startedAt = Date.now();
  return () => {
    if (!apiKeyOverride) void reporter?.recovered(provider, startedAt);
  };
}
