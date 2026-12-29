import { AgentFailureReason } from '@genfeedai/contracts';
import type { ProviderBalanceFailure } from '@libs/logger/sentry-error-reporter';

/**
 * Typed, non-generic failure raised when Replicate's API rejects a request
 * with a well-known HTTP status (e.g. 402 insufficient credit). Callers use
 * `reason`/`isRetryable` to classify the failure instead of pattern-matching
 * on the raw error message.
 */
export class ReplicateProviderError extends Error {
  /**
   * Set when our Replicate balance caused the refusal (402, or the 429 a low
   * balance brings), so the error log reports one alertable Sentry issue.
   */
  readonly providerBalance?: ProviderBalanceFailure;
  readonly reason: AgentFailureReason;
  readonly isRetryable: boolean;
  readonly statusCode?: number;
  readonly retryAfterMs?: number;
  readonly circuitBroken: boolean;

  constructor(
    reason: AgentFailureReason,
    message: string,
    options: {
      isCustomerKey?: boolean;
      circuitBroken?: boolean;
      isRetryable: boolean;
      retryAfterMs?: number;
      statusCode?: number;
    },
  ) {
    super(message);
    this.name = ReplicateProviderError.name;
    this.reason = reason;
    this.isRetryable = options.isRetryable;
    this.statusCode = options.statusCode;
    this.retryAfterMs = options.retryAfterMs;
    this.circuitBroken = options.circuitBroken ?? false;
    if (options.isCustomerKey) return;
    if (reason === AgentFailureReason.INSUFFICIENT_CREDITS)
      this.providerBalance = {
        failure: 'insufficient-credit',
        provider: 'replicate',
      };
    else if (reason === AgentFailureReason.RATE_LIMITED)
      this.providerBalance = { failure: 'throttled', provider: 'replicate' };
  }
}

// A status read can also return 402 or 429 after acceptance. Only wrap
// quota errors observed on the prediction creation call.
export class ReplicateSubmissionRefusedError extends ReplicateProviderError {
  constructor(error: ReplicateProviderError) {
    super(error.reason, error.message, {
      ...error,
      isCustomerKey: !error.providerBalance,
    });
    this.cause = error;
  }
}

/** Replicate's `Retry-After` (seconds) on a 429, from a Response or a plain headers object. */
function readReplicateRetryAfterMs(error: unknown): number | undefined {
  const headers = (error as { response?: { headers?: unknown } })?.response
    ?.headers;
  let raw: unknown;
  if (headers && typeof (headers as Headers).get === 'function') {
    raw = (headers as Headers).get('retry-after');
  } else if (headers && typeof headers === 'object') {
    raw = (headers as Record<string, unknown>)['retry-after'];
  }
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}

/** True when Replicate refused a request due to account credit depletion or rate-limit throttling. */
export function isReplicateQuotaError(
  error: unknown,
): error is ReplicateProviderError {
  return (
    error instanceof ReplicateProviderError &&
    (error.reason === AgentFailureReason.INSUFFICIENT_CREDITS ||
      error.reason === AgentFailureReason.RATE_LIMITED)
  );
}

function readStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }

  const status = (
    error as { status?: unknown; response?: { status?: unknown } }
  ).status;
  if (typeof status === 'number') {
    return status;
  }

  const response = (error as { response?: { status?: unknown } }).response;
  if (response && typeof response === 'object' && 'status' in response) {
    const responseStatus = (response as { status?: unknown }).status;
    return typeof responseStatus === 'number' ? responseStatus : undefined;
  }

  return undefined;
}

/**
 * HTTP statuses that Replicate answers before it creates a prediction: the
 * request was refused, so no work started and nothing can be billed. 408 and
 * 409 are left out because a timeout or a conflict can follow a request that
 * was in fact accepted.
 */
function isDefiniteRejectionStatus(statusCode: number | undefined): boolean {
  return (
    statusCode !== undefined &&
    statusCode >= 400 &&
    statusCode < 500 &&
    statusCode !== 408 &&
    statusCode !== 409
  );
}

function classifyRejection(
  statusCode: number,
  providerMessage: string | undefined,
): {
  isRetryable: boolean;
  message: string;
  reason: AgentFailureReason;
} {
  switch (statusCode) {
    case 402:
      return {
        isRetryable: false,
        message: 'Replicate rejected the request due to insufficient credit.',
        reason: AgentFailureReason.INSUFFICIENT_CREDITS,
      };
    case 429:
      // Replicate throttles an account harder as its balance nears zero, so a
      // low balance surfaces as a 429, not a 402.
      return {
        isRetryable: true,
        message: 'Replicate throttled the request (rate limit or low credit).',
        reason: AgentFailureReason.RATE_LIMITED,
      };
    case 401:
      return {
        isRetryable: false,
        message: 'Replicate rejected the API key.',
        reason: AgentFailureReason.PROVIDER_AUTHENTICATION,
      };
    case 403:
      return {
        isRetryable: false,
        message: 'Replicate denied access to this model.',
        reason: AgentFailureReason.PROVIDER_ACCESS_DENIED,
      };
    case 404:
      return {
        isRetryable: false,
        message: 'Replicate does not know this model.',
        reason: AgentFailureReason.MODEL_UNAVAILABLE,
      };
    default:
      return {
        isRetryable: false,
        message:
          providerMessage ??
          `Replicate rejected the request with status ${statusCode}.`,
        reason: AgentFailureReason.PROVIDER_CONFIGURATION,
      };
  }
}

/**
 * Maps a raw error thrown by the `replicate` SDK to a typed
 * {@link ReplicateProviderError} when Replicate refused the request with a 4xx
 * status. Returns the original error unchanged otherwise: a 5xx or a dropped
 * connection can follow a prediction that was created, so its outcome stays
 * unknown.
 */
export function toReplicateProviderError(
  error: unknown,
  isCustomerKey = false,
): Error {
  if (error instanceof ReplicateProviderError) {
    if (isCustomerKey && error.providerBalance)
      return new ReplicateProviderError(error.reason, error.message, {
        ...error,
        isCustomerKey,
      });
    return error;
  }

  const statusCode = readStatusCode(error);
  if (statusCode !== undefined && isDefiniteRejectionStatus(statusCode)) {
    const { isRetryable, message, reason } = classifyRejection(
      statusCode,
      error instanceof Error ? error.message : undefined,
    );
    return new ReplicateProviderError(reason, message, {
      isRetryable,
      isCustomerKey,
      retryAfterMs:
        statusCode === 429 ? readReplicateRetryAfterMs(error) : undefined,
      statusCode,
    });
  }

  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Replicate created the prediction and then reported it `failed` or
 * `canceled`. The outcome is known and final: nothing will finish, so the
 * output is failed and its credit hold released at once, unlike a dropped
 * connection where the prediction may still be running.
 */
export class ReplicatePredictionFailedError extends Error {
  readonly predictionId: string;
  readonly status: string;

  constructor(predictionId: string, status: string, providerMessage?: string) {
    super(
      `Replicate prediction ${predictionId} ${status} before output${
        providerMessage ? `: ${providerMessage}` : ''
      }`,
    );
    this.name = ReplicatePredictionFailedError.name;
    this.predictionId = predictionId;
    this.status = status;
  }
}

/**
 * True when the outcome is known to be a failure, so the credit hold can be
 * released at once: Replicate refused the submission outright (no prediction
 * exists), or it ran the prediction and reported it failed.
 */
export function isReplicateSubmissionRejected(error: unknown): boolean {
  return (
    error instanceof ReplicatePredictionFailedError ||
    (error instanceof ReplicateProviderError &&
      isDefiniteRejectionStatus(error.statusCode))
  );
}
