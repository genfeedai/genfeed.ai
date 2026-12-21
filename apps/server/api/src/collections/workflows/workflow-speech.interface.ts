/** One speech step that Genfeed's own ElevenLabs key speaks. */
export interface WorkflowSpeechRequest {
  brandId?: string;
  /** Catalog model key. Without one the brand's default or Auto decides. */
  model?: string;
  organizationId: string;
  text: string;
  voiceId: string;
}

export interface WorkflowSpeechEstimateRequest
  extends Omit<WorkflowSpeechRequest, 'text' | 'voiceId'> {
  /** Unknown while an earlier step still has to write it. */
  text?: string;
}

export interface PreparedWorkflowSpeech {
  apiKey: string;
  /** The price of exactly this text. */
  credits: number;
  externalVoiceId: string;
  providerModelId: string;
}
