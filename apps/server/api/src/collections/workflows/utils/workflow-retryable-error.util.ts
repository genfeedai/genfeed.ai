import { isActionContractFailureMessage } from '@genfeedai/workflows/engine';

/**
 * Shared allowlist of transient failure patterns for workflow system runs and
 * retried workflow nodes. Deterministic failures (validation, authorization,
 * missing records, action-contract violations) must never match here.
 */
const TRANSIENT_ERROR_PATTERNS = [
  'rate limit',
  'too many requests',
  'timeout',
  'timed out',
  'etimedout',
  'econnreset',
  'econnrefused',
  'econnaborted',
  'epipe',
  'eai_again',
  'enotfound',
  'socket hang up',
  'fetch failed',
  'service unavailable',
  'bad gateway',
  'temporarily unavailable',
  'deadlock',
  'write conflict',
  'connection terminated',
  'connection closed',
  'connection lost',
] as const;

const TRANSIENT_HTTP_STATUS = /\b(?:429|500|502|503|504)\b/;

/** The refusals of our own wallet. A provider's own billing error is not one. */
const CREDIT_SHORTFALL = /insufficient (?:organization )?credits[.:]/i;

/** Whether a step was refused because the organization's balance was too low. */
export function isCreditShortfallMessage(message: string): boolean {
  return CREDIT_SHORTFALL.test(message);
}

/** Prisma connection, pool-timeout and write-conflict codes. */
const TRANSIENT_PRISMA_CODE = /\bP(?:1001|1002|1008|1017|2024|2034)\b/;

/**
 * Whether a persisted or flattened workflow error message represents a
 * transient failure that is eligible for retry.
 */
export function isRetryableWorkflowErrorMessage(
  message: string,
  code = '',
): boolean {
  if (!message && !code) {
    return false;
  }
  if (isActionContractFailureMessage(message)) {
    return false;
  }
  const text = code ? `${code} ${message}` : message;
  const normalized = text.toLowerCase();

  return (
    TRANSIENT_ERROR_PATTERNS.some((pattern) => normalized.includes(pattern)) ||
    TRANSIENT_HTTP_STATUS.test(text) ||
    TRANSIENT_PRISMA_CODE.test(text)
  );
}
