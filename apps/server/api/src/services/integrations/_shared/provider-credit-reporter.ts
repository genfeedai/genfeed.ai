export const CREDIT_PROVIDER_NAMES = {
  replicate: 'Replicate',
  fal: 'fal.ai',
  twitter: 'X',
  crun: 'Crun',
  openrouter: 'OpenRouter',
  apify: 'Apify',
  heygen: 'HeyGen',
  higgsfield: 'Higgsfield',
  bfl: 'BFL',
  google: 'Google',
  runway: 'Runway',
  xai: 'xAI',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  hedra: 'Hedra',
} as const;
export type CreditProvider = keyof typeof CREDIT_PROVIDER_NAMES;

/** Providers depend only on this token, never the outbox's dependency graph. */
export abstract class ProviderCreditReporter {
  abstract refused(provider: CreditProvider): void;
  abstract recovered(provider: CreditProvider): void;
  abstract llmFailure(provider: 'openai' | 'anthropic', error: unknown): void;
}
