import {
  PlatformStatusState,
  type PlatformStatusTone,
} from '@genfeedai/contracts';

/** The dot colour of each state. One table, so a state never changes colour between screens. */
export const PLATFORM_STATUS_TONE: Record<
  PlatformStatusState,
  PlatformStatusTone
> = {
  [PlatformStatusState.AVAILABLE]: 'success',
  [PlatformStatusState.DEGRADED]: 'warning',
  [PlatformStatusState.FAILED]: 'error',
  [PlatformStatusState.NO_OBSERVATIONS]: 'neutral',
  [PlatformStatusState.NOT_RECORDED]: 'neutral',
  [PlatformStatusState.PENDING]: 'neutral',
  [PlatformStatusState.SCHEDULED]: 'success',
  [PlatformStatusState.SENT]: 'success',
  [PlatformStatusState.SKIPPED]: 'neutral',
  [PlatformStatusState.SUBMITTING]: 'warning',
};

/** Trend collection: a failed attempt degrades the platform; any available one makes it available. */
export function getCollectionPlatformState(
  receipts: readonly { outcome: string }[],
): PlatformStatusState {
  if (receipts.some((receipt) => receipt.outcome.endsWith('failed'))) {
    return PlatformStatusState.DEGRADED;
  }
  if (receipts.some((receipt) => receipt.outcome.endsWith('available'))) {
    return PlatformStatusState.AVAILABLE;
  }
  return receipts.length > 0
    ? PlatformStatusState.NO_OBSERVATIONS
    : PlatformStatusState.NOT_RECORDED;
}

/** A livestream chat delivery: sent, skipped or failed. */
export function getDeliveryPlatformState(
  status: 'sent' | 'skipped' | 'failed',
): PlatformStatusState {
  switch (status) {
    case 'sent':
      return PlatformStatusState.SENT;
    case 'skipped':
      return PlatformStatusState.SKIPPED;
    case 'failed':
      return PlatformStatusState.FAILED;
  }
}

/** One platform of a batch post submission. */
export function getSubmissionPlatformState(
  status: 'pending' | 'submitting' | 'completed' | 'failed',
): PlatformStatusState {
  switch (status) {
    case 'pending':
      return PlatformStatusState.PENDING;
    case 'submitting':
      return PlatformStatusState.SUBMITTING;
    case 'completed':
      return PlatformStatusState.SCHEDULED;
    case 'failed':
      return PlatformStatusState.FAILED;
  }
}
