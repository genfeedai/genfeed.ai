/**
 * `POST /voices/generate/quote` attributes: the price `POST /voices/generate`
 * charges for the same body. Speech on the workspace's own provider key costs
 * no platform credits.
 */
export interface SpeechGenerationQuote {
  billingMode: 'byok' | 'platform';
  /** Billable characters of the submitted text. */
  characters: number;
  credits: number;
  modelKey: string;
}
