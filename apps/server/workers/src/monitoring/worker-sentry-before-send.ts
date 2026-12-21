import type { ErrorEvent, EventHint } from '@sentry/nestjs';
import { CredentialRefreshAttemptFailedError } from '@workers/crons/credentials/credential-refresh-attempt-failed.error';
import {
  isExpectedPublishRefusal,
  workflowFailureFingerprint,
} from '@workers/monitoring/workflow-failure-fingerprint';

/**
 * Sentry's BullMQ hook captures every error a processor throws. A failed
 * credential refresh attempt is dropped here because `CronCredentialsService`
 * already reported it, or chose to only warn, before the job threw
 * (API-GENFEED-AI-MN).
 */
export function workerSentryBeforeSend(
  event: ErrorEvent,
  hint: EventHint,
): ErrorEvent | null {
  const error = hint.originalException;
  if (
    error instanceof CredentialRefreshAttemptFailedError ||
    isExpectedPublishRefusal(error)
  )
    return null;
  const fingerprint = workflowFailureFingerprint(error);
  if (fingerprint) event.fingerprint = fingerprint;
  return event;
}
