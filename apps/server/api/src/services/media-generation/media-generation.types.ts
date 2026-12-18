export interface MediaGenerationJob {
  model: string;
  /** Groups the outputs of one request, whose images share its provider lane. */
  requestId: string;
  /** The model's own input fields. */
  input: Record<string, unknown>;
  /** A job the provider already accepted; it is awaited, never resubmitted. */
  resumeExternalId?: string | null;
  /** Called as soon as the provider accepts the job, so it can be resumed. */
  onSubmitted: (externalId: string) => Promise<void>;
}

export interface SpeechGenerationRequest {
  languageCode?: string;
  model: string;
  speed?: number;
  text: string;
  voiceId: string;
}

export interface MediaJobLimits {
  downloadDeadlineMs: number;
  maxBytes: number;
  waitMs: number;
}
