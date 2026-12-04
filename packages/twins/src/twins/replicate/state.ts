export type PredictionStatus =
  | 'starting'
  | 'processing'
  | 'succeeded'
  | 'failed'
  | 'canceled';

export interface Prediction {
  id: string;
  /** `owner/name`, or null when created from a version. */
  model: string | null;
  version: string;
  input: Record<string, unknown>;
  output: unknown;
  error: string | null;
  status: PredictionStatus;
  logs: string;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  urls: { cancel: string; get: string };
  webhook?: string;
  webhook_events_filter?: string[];
}

export interface WebhookDelivery {
  predictionId: string;
  status: number | null;
  error?: string;
}

export interface ReplicateTwinOptions {
  /** Signing secret shared with the app's `REPLICATE_WEBHOOK_SIGNING_SECRET`: `whsec_` plus base64. */
  webhookSecret: string;
  /** Where a prediction's output files are served. Default `https://media.example.com`. */
  outputBase?: string;
}

export interface ReplicateState {
  counter: number;
  predictions: Record<string, Prediction>;
  deliveries: WebhookDelivery[];
}

export function emptyState(): ReplicateState {
  return { counter: 0, deliveries: [], predictions: {} };
}

/** Deterministic, so a journal read back matches run to run. */
export function nextPredictionId(state: ReplicateState): string {
  state.counter += 1;
  return `twinprediction${String(state.counter).padStart(6, '0')}`;
}
