/**
 * Where one platform stands in a per-platform report: collection health,
 * a livestream delivery, a batch submission. `PlatformStatus` renders the
 * state and the tone and label follow from it, so no screen maps its own
 * strings to a colour.
 */
export enum PlatformStatusState {
  AVAILABLE = 'available',
  DEGRADED = 'degraded',
  NO_OBSERVATIONS = 'no_observations',
  NOT_RECORDED = 'not_recorded',
  PENDING = 'pending',
  SUBMITTING = 'submitting',
  SCHEDULED = 'scheduled',
  SENT = 'sent',
  SKIPPED = 'skipped',
  FAILED = 'failed',
}

/** The colour family of the dot beside a platform status. */
export type PlatformStatusTone = 'success' | 'warning' | 'error' | 'neutral';
