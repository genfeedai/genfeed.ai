import { ServiceUnavailableException } from '@nestjs/common';
import { type AxiosError, isAxiosError } from 'axios';

interface ApifyApiError {
  message?: string;
  type?: string;
}

interface ApifyErrorPayload {
  error?: ApifyApiError;
}

/**
 * Apify error types that mean the whole account is blocked until the owner
 * raises the limit or the billing period rolls over — not a per-actor or
 * per-request failure.
 */
const ACCOUNT_LIMIT_ERROR_TYPES = new Set([
  'monthly-usage-hard-limit-exceeded',
  'usage-limit-exceeded',
]);

/**
 * `platform-feature-disabled` is Apify's generic account-level refusal, so it
 * only counts as a usage limit when the message says so.
 */
const ACCOUNT_LIMIT_MESSAGE_PATTERN =
  /(monthly|usage)[^.]*\b(hard\s+)?limit\s+exceeded/i;

const AUTHORIZATION_ERROR_TYPES = new Set([
  'token-not-provided',
  'user-or-token-not-found',
]);

function getApifyErrorBody(error: unknown): ApifyApiError | undefined {
  const axiosError = error as AxiosError<ApifyErrorPayload> | null | undefined;
  const apiError = axiosError?.response?.data?.error;

  return typeof apiError === 'object' && apiError !== null
    ? apiError
    : undefined;
}

export function getApifyErrorStatus(error: unknown): number | undefined {
  const axiosError = error as AxiosError<ApifyErrorPayload> | null | undefined;
  const status = axiosError?.response?.status;

  return typeof status === 'number' && Number.isFinite(status)
    ? status
    : undefined;
}

export function getApifyErrorType(error: unknown): string | undefined {
  const type = getApifyErrorBody(error)?.type;

  return typeof type === 'string' && type.length > 0 ? type : undefined;
}

export function getApifyErrorMessage(error: unknown): string | undefined {
  const message = getApifyErrorBody(error)?.message;
  if (typeof message === 'string' && message.length > 0) {
    return message;
  }

  if (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { message?: unknown }).message === 'string'
  ) {
    return (error as { message: string }).message;
  }

  return undefined;
}

/**
 * True when Apify refused the call because the account exhausted its plan
 * usage. Every subsequent call fails the same way until the owner acts, so
 * callers must stop retrying rather than hammer the API.
 */
export function isApifyAccountLimitError(error: unknown): boolean {
  const status = getApifyErrorStatus(error);
  if (status !== 403 && status !== 402) {
    return false;
  }

  const type = getApifyErrorType(error);
  if (type && ACCOUNT_LIMIT_ERROR_TYPES.has(type)) {
    return true;
  }

  if (status === 402) return false;
  const message = getApifyErrorMessage(error);

  return Boolean(message && ACCOUNT_LIMIT_MESSAGE_PATTERN.test(message));
}

/**
 * True when the token itself is missing, unknown, or rejected — a credential
 * problem rather than a usage problem.
 */
/**
 * A start is ambiguous when Apify may have accepted the run but the response
 * never arrived. 4xx means the run was refused. Missing status is a timeout
 * or network failure and must not be treated as proof the run did not start.
 */
export function isAmbiguousApifyStartError(error: unknown): boolean {
  const status = getApifyErrorStatus(error);
  if (status === undefined) return true;
  return status >= 500;
}

/**
 * True when reading a run failed for a reason that says nothing about the run:
 * Apify was briefly down, throttled the read, or never answered. The run keeps
 * going, so the caller should read it again.
 */
export function isTransientApifyReadError(error: unknown): boolean {
  const status = getApifyErrorStatus(error);
  if (status === undefined) return isAxiosError(error);
  return status >= 500 || status === 408 || status === 429;
}

export function isApifyAuthorizationError(error: unknown): boolean {
  if (isApifyAccountLimitError(error)) {
    return false;
  }

  if (getApifyErrorStatus(error) === 401) {
    return true;
  }

  const type = getApifyErrorType(error);

  return Boolean(type && AUTHORIZATION_ERROR_TYPES.has(type));
}

/**
 * Compact one-line summary for logs, so an Apify failure is readable without
 * dumping an axios stack trace on every occurrence.
 */
export function describeApifyError(error: unknown): string {
  const status = getApifyErrorStatus(error);
  const type = getApifyErrorType(error);
  const message = getApifyErrorMessage(error);

  if (status === 402)
    return type && ACCOUNT_LIMIT_ERROR_TYPES.has(type)
      ? `402${type}`
      : '402 payment required';
  const prefix = [status, type].filter(Boolean).join(' ');
  if (!prefix) {
    return message ?? 'Unknown Apify error';
  }

  return message ? `${prefix}: ${message}` : prefix;
}

/**
 * Thrown instead of calling Apify while an account-limit suspension is
 * active. Callers log it as one quiet line, not as a failed request.
 */
export class ApifyAccountSuspendedException extends ServiceUnavailableException {
  constructor(reason: string, suspendedUntilMs: number) {
    super(
      `Apify is over its account usage limit (${reason}). Calls are suspended until ${new Date(suspendedUntilMs).toISOString()}.`,
    );
  }
}
