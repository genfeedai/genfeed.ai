import { isRetryableWorkflowErrorMessage } from '@api/collections/workflows/utils/workflow-retryable-error.util';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { isActionContractFailureMessage } from '@genfeedai/workflows/engine';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { UnrecoverableError } from 'bullmq';

/**
 * A `system-run` job is retried only when its failure looks transient. This is
 * an allowlist on purpose: node errors reach the processor flattened into a
 * string, so an unrecognised failure is safer to surface once than to repeat
 * three times on a shared, rate-limited queue (#5633).
 */

/**
 * A Nest `HttpException` carries its status separately from a message that is
 * only the class name ("Http Exception") when the body is an object, so the
 * text patterns below never see a transient 503 such as an unverifiable
 * organization-module check.
 */
function readHttpStatus(error: unknown): number | undefined {
  if (!isRecord(error)) return undefined;
  const status =
    typeof error.getStatus === 'function' ? error.getStatus() : error.status;
  return typeof status === 'number' ? status : undefined;
}

export function isRetryableSystemRunError(error: unknown): boolean {
  if (error instanceof UnrecoverableError) {
    return false;
  }
  const message = getErrorMessage(error);
  // Deterministic: the same graph and input fail identically on every retry,
  // even when the message happens to contain a transient-looking word.
  if (isActionContractFailureMessage(message)) {
    return false;
  }
  if (isRecord(error) && typeof error.isRetryable === 'boolean') {
    return error.isRetryable;
  }

  const httpStatus = readHttpStatus(error);
  if (httpStatus === 429 || (httpStatus !== undefined && httpStatus >= 500)) {
    return true;
  }

  const code =
    isRecord(error) && 'code' in error ? String(error.code ?? '') : '';

  return isRetryableWorkflowErrorMessage(message, code);
}

/** Wraps a non-retryable failure so BullMQ fails the job without another attempt. */
export function toTerminalSystemRunError(error: unknown): UnrecoverableError {
  if (error instanceof UnrecoverableError) {
    return error;
  }
  const terminal = new UnrecoverableError(getErrorMessage(error));
  if (error instanceof Error) {
    terminal.stack = error.stack;
    terminal.cause = error;
  }
  return terminal;
}
