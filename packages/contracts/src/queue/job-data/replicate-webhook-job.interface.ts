export interface ReplicateWebhookJobData {
  signedPayload: Record<string, unknown>;
  workflowContinuationId?: string;
}
