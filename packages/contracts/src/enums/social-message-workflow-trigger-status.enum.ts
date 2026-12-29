export enum SocialMessageWorkflowTriggerStatus {
  PENDING = 'pending',
  ENQUEUEING = 'enqueueing',
  QUEUED = 'queued',
  FAILED = 'failed',
  /** Backfilled: no workflow may ever start for it. */
  SKIPPED = 'skipped',
}
