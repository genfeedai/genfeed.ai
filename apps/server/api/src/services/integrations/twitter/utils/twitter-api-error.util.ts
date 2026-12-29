import { isObjectLike } from '@genfeedai/utils/data/extract.util';
import type { ProviderBalanceFailure } from '@libs/logger/sentry-error-reporter';

// X answers 402 CreditsDepleted when the account is out of credits, and a 403
// problem of type `spend-cap-reached` when its monthly spend cap is used up.
const CREDITS_DEPLETED_ERROR_PATTERN =
  /credits?-?depleted|spend-?cap-?reached|monthly spend cap/i;

// X answers 403 not-authorized-for-resource when the target post restricts who
// can reply to or quote it. That is a per-post policy refusal, not a broken
// OAuth connection or server fault.
const REPLY_RESTRICTION_ERROR_PATTERN =
  /only reply to or quote posts|not allowed to reply|cannot reply|reply to this conversation is not allowed|who can reply/i;

function readFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function readMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  if (isObjectLike(error)) {
    if (typeof error.message === 'string' && error.message.trim().length > 0) {
      return error.message;
    }
    const data = isObjectLike(error.data) ? error.data : undefined;
    if (typeof data?.detail === 'string' && data.detail.trim().length > 0) {
      return data.detail;
    }
    if (typeof data?.title === 'string' && data.title.trim().length > 0) {
      return data.title;
    }
  }
  return String(error ?? 'Unknown error');
}

function readStatus(error: unknown): number | undefined {
  if (!isObjectLike(error)) {
    return undefined;
  }
  const data = isObjectLike(error.data) ? error.data : undefined;
  return (
    readFiniteNumber(error.status) ??
    readFiniteNumber(error.code) ??
    readFiniteNumber(data?.status)
  );
}

function readRateLimitResetIso(error: unknown): string | undefined {
  if (!isObjectLike(error)) {
    return undefined;
  }

  if (
    error.rateLimitReset instanceof Date &&
    !Number.isNaN(error.rateLimitReset.getTime())
  ) {
    return error.rateLimitReset.toISOString();
  }

  const headers = isObjectLike(error.headers) ? error.headers : undefined;
  const rateLimit = isObjectLike(error.rateLimit) ? error.rateLimit : undefined;
  const rawReset =
    rateLimit?.reset ?? headers?.['x-rate-limit-reset'] ?? error.rateLimitReset;
  const reset = readFiniteNumber(rawReset);
  if (reset === undefined) {
    return undefined;
  }

  const millis = reset < 1_000_000_000_000 ? reset * 1000 : reset;
  const date = new Date(millis);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export const X_TIER_LIMITATION_ERROR =
  'This X account cannot do that yet. Reconnect X with full access, or try again later.';
export const X_RATE_LIMIT_ERROR = 'X is busy. Wait a moment and try again.';
export const X_CREDENTIAL_ERROR =
  'X is not connected for this brand. Connect X and try again.';

function readAxiosStatus(error: unknown): number | undefined {
  if (!isObjectLike(error)) {
    return undefined;
  }
  const response = isObjectLike(error.response) ? error.response : undefined;
  return readFiniteNumber(response?.status);
}

export function readTwitterHttpStatus(error: unknown): number | undefined {
  return readStatus(error) ?? readAxiosStatus(error);
}

function readOAuthErrorText(error: unknown): string {
  if (!isObjectLike(error)) {
    return '';
  }

  const response = isObjectLike(error.response) ? error.response : undefined;
  const responseData = isObjectLike(response?.data) ? response.data : undefined;
  const data = isObjectLike(error.data) ? error.data : undefined;
  return [
    responseData?.error,
    responseData?.error_description,
    data?.error,
    data?.error_description,
    error.error,
    error.error_description,
  ]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .toLowerCase();
}

/** Expected callback failures caused by an expired, reused, or mismatched PKCE code. */
export function isTwitterOAuthCodeError(error: unknown): boolean {
  const oauthText = readOAuthErrorText(error);
  if (oauthText.includes('invalid_client')) {
    return false;
  }

  return (
    oauthText.includes('invalid_grant') ||
    oauthText.includes('authorization code') ||
    oauthText.includes('code verifier') ||
    oauthText.includes('code_verifier') ||
    oauthText.includes('expired code') ||
    oauthText.includes('already used')
  );
}

/**
 * True when X/Twitter rejected this deployment's own OAuth app credentials
 * (client id/secret or app type mismatch), rather than a caller-supplied
 * authorization code or token. This is a deployment configuration failure,
 * not a transient or per-user error.
 */
export function isTwitterClientAuthError(error: unknown): boolean {
  const status = readTwitterHttpStatus(error);
  const oauthText = readOAuthErrorText(error);
  const message = readMessage(error).toLowerCase();

  const hasClientAuthText =
    oauthText.includes('invalid_client') ||
    oauthText.includes('unauthorized_client') ||
    message.includes('invalid_client') ||
    message.includes('unauthorized_client');

  return (status === 401 && hasClientAuthText) || hasClientAuthText;
}

/**
 * True when the OAuth2 token endpoint definitively rejected a refresh token
 * (`invalid_grant`, X's invalid-token response, or HTTP 401). Other request
 * errors and app authentication failures do not establish a revoked grant.
 */
export function isTwitterRefreshTokenRejectedError(error: unknown): boolean {
  if (isTwitterClientAuthError(error)) {
    return false;
  }

  const status = readTwitterHttpStatus(error);
  const oauthText = readOAuthErrorText(error);
  return (
    status === 401 ||
    oauthText.includes('invalid_grant') ||
    (status === 400 &&
      oauthText.includes('invalid_request') &&
      oauthText.includes('value passed for the token was invalid'))
  );
}

export function isTwitterAuthorizationError(error: unknown): boolean {
  if (isTwitterScopeOrTierError(error) || isTwitterRateLimitError(error)) {
    return false;
  }

  const status = readStatus(error) ?? readAxiosStatus(error);
  const message = readMessage(error).toLowerCase();
  return (
    status === 401 ||
    message.includes('401') ||
    message.includes('unauthorized') ||
    message.includes('invalid token') ||
    message.includes('token expired') ||
    message.includes('could not authenticate')
  );
}

export function isTwitterScopeOrTierError(error: unknown): boolean {
  const status = readStatus(error) ?? readAxiosStatus(error);
  const message = readMessage(error).toLowerCase();
  const title = isObjectLike(error)
    ? String(
        (isObjectLike(error.response) && isObjectLike(error.response.data)
          ? error.response.data.title
          : undefined) ??
          (isObjectLike(error.data) ? error.data.title : undefined) ??
          '',
      ).toLowerCase()
    : '';

  return (
    status === 403 ||
    status === 453 ||
    message.includes('403') ||
    message.includes('453') ||
    message.includes('not authorized') ||
    message.includes('client-not-enrolled') ||
    message.includes('oauth1apppermissions') ||
    message.includes('access level') ||
    message.includes('elevated') ||
    message.includes('forbidden') ||
    title.includes('client-not-enrolled')
  );
}

/**
 * X answered 429 or said so in words. Unlike {@link isTwitterRateLimitError},
 * quota headers on any other response (a 403 carries them too) do not count.
 */
export function isTwitterRateLimitResponse(error: unknown): boolean {
  const status = readStatus(error) ?? readAxiosStatus(error);
  const message = readMessage(error).toLowerCase();
  return (
    status === 429 ||
    message.includes('429') ||
    message.includes('rate limit') ||
    message.includes('too many requests')
  );
}

/**
 * X sends quota headers with an out-of-credits answer too, but waiting does not
 * clear that one, so it is never a rate limit.
 */
export function isTwitterRateLimitError(error: unknown): boolean {
  return (
    !isTwitterCreditsDepletedError(error) &&
    (isTwitterRateLimitResponse(error) ||
      (isObjectLike(error) && isObjectLike(error.rateLimit)))
  );
}

export function getTwitterRetryAfterMs(
  error: unknown,
  fallbackMs: number,
  maximumMs: number,
): number {
  if (!isObjectLike(error)) {
    return fallbackMs;
  }

  const response = isObjectLike(error.response) ? error.response : undefined;
  const headers = isObjectLike(response?.headers)
    ? response.headers
    : isObjectLike(error.headers)
      ? error.headers
      : undefined;
  const retryAfter = readFiniteNumber(headers?.['retry-after']);
  if (retryAfter !== undefined && retryAfter >= 0) {
    return Math.min(retryAfter * 1_000, maximumMs);
  }

  const headerReset = readFiniteNumber(headers?.['x-rate-limit-reset']);
  if (headerReset !== undefined) {
    const millis =
      headerReset < 1_000_000_000_000 ? headerReset * 1000 : headerReset;
    const waitMs = millis - Date.now();
    if (Number.isFinite(waitMs) && waitMs > 0) {
      return Math.min(waitMs, maximumMs);
    }
  }

  const resetIso = readRateLimitResetIso(error);
  if (resetIso) {
    const waitMs = new Date(resetIso).getTime() - Date.now();
    if (Number.isFinite(waitMs) && waitMs > 0) {
      return Math.min(waitMs, maximumMs);
    }
  }

  return fallbackMs;
}

/**
 * Map X/Twitter API failures to distinct, actionable agent-facing classes.
 * Never collapse tier, rate-limit, or credential errors into an empty success.
 */
export function mapTwitterApiError(error: unknown): string {
  if (isTwitterCreditsDepletedError(error)) {
    return X_CREDITS_DEPLETED_ERROR;
  }

  const message = readMessage(error);
  const lower = message.toLowerCase();
  const status = readStatus(error);

  const isTierLimitation =
    status === 403 ||
    status === 453 ||
    lower.includes('403') ||
    lower.includes('453') ||
    lower.includes('not authorized') ||
    lower.includes('client-not-enrolled') ||
    lower.includes('oauth1apppermissions') ||
    lower.includes('access level') ||
    lower.includes('elevated');

  if (isTierLimitation) {
    return X_TIER_LIMITATION_ERROR;
  }

  const isRateLimited =
    status === 429 ||
    lower.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    (isObjectLike(error) && isObjectLike(error.rateLimit));

  if (isRateLimited) {
    const resetAt = readRateLimitResetIso(error);
    return resetAt
      ? `X is busy. Try again after ${resetAt}.`
      : X_RATE_LIMIT_ERROR;
  }

  const isCredential =
    status === 401 ||
    lower.includes('credential') ||
    lower.includes('token') ||
    lower.includes('unauthorized') ||
    lower.includes('401');

  if (isCredential) {
    return X_CREDENTIAL_ERROR;
  }

  return message;
}

function readProviderDetail(error: unknown): string | undefined {
  if (!isObjectLike(error)) {
    return undefined;
  }
  const data = isObjectLike(error.data) ? error.data : undefined;
  if (!data) {
    return undefined;
  }
  const detail =
    typeof data.detail === 'string' ? data.detail.trim() : undefined;
  const title = typeof data.title === 'string' ? data.title.trim() : undefined;
  return detail || title || undefined;
}

/**
 * True when an X post lookup answered that the post does not exist, as a
 * partial response (`errors` without `data`) or as a thrown error carrying the
 * same problem. A protected, suspended or deleted author is not covered: only
 * the provider's own resource-not-found problem counts.
 */
export function isTwitterPostNotFound(lookup: unknown): boolean {
  if (!isObjectLike(lookup)) {
    return false;
  }
  const data = isObjectLike(lookup.data) ? lookup.data : undefined;
  if (typeof data?.id === 'string') {
    return false;
  }
  // X puts the problem type on the response body itself as well as on its
  // `errors` items.
  if (
    typeof data?.type === 'string' &&
    data.type.endsWith('/resource-not-found')
  ) {
    return true;
  }
  const errors = Array.isArray(lookup.errors)
    ? lookup.errors
    : isObjectLike(lookup.data) && Array.isArray(lookup.data.errors)
      ? lookup.data.errors
      : [];
  return errors.some(
    (problem) =>
      isObjectLike(problem) &&
      typeof problem.type === 'string' &&
      problem.type.endsWith('/resource-not-found'),
  );
}

/**
 * The posts a batch lookup reported as not existing. X answers 200 and names
 * each one in `errors`. A post it withholds (a protected author, private
 * metrics) carries another problem type and is not in here.
 */
export function readMissingTweetIds(errors: unknown): string[] {
  if (!Array.isArray(errors)) {
    return [];
  }
  return errors.flatMap((problem) =>
    isObjectLike(problem) &&
    typeof problem.type === 'string' &&
    problem.type.endsWith('/resource-not-found') &&
    problem.resource_type === 'tweet' &&
    typeof problem.resource_id === 'string'
      ? [problem.resource_id]
      : [],
  );
}

export const X_CREDITS_DEPLETED_ERROR =
  'X API credits depleted or monthly spend cap reached. Add credits or raise the spend cap in the X developer account, then retry.';

/** The X API account has no credits or hit its spend cap: a retry fails until an operator acts. */
export function isTwitterCreditsDepletedError(error: unknown): boolean {
  if (!isObjectLike(error)) {
    return false;
  }
  const data = isObjectLike(error.data) ? error.data : undefined;
  const title = typeof data?.title === 'string' ? data.title : '';
  const type = typeof data?.type === 'string' ? data.type : '';
  const detail = typeof data?.detail === 'string' ? data.detail : '';
  const message = readMessage(error);
  return (
    readStatus(error) === 402 ||
    CREDITS_DEPLETED_ERROR_PATTERN.test(`${title} ${type} ${detail} ${message}`)
  );
}

/**
 * True when X answered 403 because the target post restricts replies or quotes
 * (e.g. "You can only reply to or quote posts where you are mentioned or are
 * the author."). Non-retryable and does not indicate a disconnected account.
 */
export function isTwitterReplyRestrictionError(error: unknown): boolean {
  const status = readStatus(error) ?? readAxiosStatus(error);
  if (status !== 403) {
    return false;
  }
  const detail = readProviderDetail(error) ?? '';
  const message = readMessage(error);
  return REPLY_RESTRICTION_ERROR_PATTERN.test(`${detail} ${message}`);
}

export type TwitterProviderErrorReason =
  | 'reply_restricted'
  | 'spend_cap_reached';

/**
 * Typed non-retryable upstream failure for expected X/Twitter quota (402/403
 * spend cap) and policy (403 reply/quote restriction) responses. Preserves
 * `code`, `status`, `data`, `headers`, and `rateLimit` from the raw SDK error
 * so downstream mappers continue reading X's problem payload.
 */
export class TwitterProviderError extends Error {
  readonly code?: number;
  readonly data?: Record<string, unknown>;
  readonly headers?: Record<string, unknown>;
  readonly isRetryable = false;
  readonly providerBalance?: ProviderBalanceFailure;
  readonly rateLimit?: Record<string, unknown>;
  readonly reason: TwitterProviderErrorReason;
  readonly status?: number;
  readonly statusCode: number;

  constructor(
    reason: TwitterProviderErrorReason,
    message: string,
    options: {
      cause?: unknown;
      data?: Record<string, unknown>;
      headers?: Record<string, unknown>;
      rateLimit?: Record<string, unknown>;
      statusCode: number;
    },
  ) {
    super(
      message,
      options.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = TwitterProviderError.name;
    this.reason = reason;
    this.statusCode = options.statusCode;
    this.status = options.statusCode;
    this.code = options.statusCode;
    this.data = options.data;
    this.headers = options.headers;
    this.rateLimit = options.rateLimit;
    if (reason === 'spend_cap_reached') {
      this.providerBalance = {
        failure: 'insufficient-credit',
        provider: 'twitter',
      };
    }
  }
}

/**
 * Maps expected X/Twitter 402/403 spend-cap and 403 reply-restriction errors
 * into a typed {@link TwitterProviderError}. Returns all other errors as-is.
 */
export function toTwitterProviderError(error: unknown): Error {
  if (error instanceof TwitterProviderError) {
    return error;
  }

  const data =
    isObjectLike(error) && isObjectLike(error.data) ? error.data : undefined;
  const headers =
    isObjectLike(error) && isObjectLike(error.headers)
      ? error.headers
      : undefined;
  const rateLimit =
    isObjectLike(error) && isObjectLike(error.rateLimit)
      ? error.rateLimit
      : undefined;

  if (isTwitterCreditsDepletedError(error)) {
    const statusCode = readTwitterHttpStatus(error) ?? 403;
    return new TwitterProviderError(
      'spend_cap_reached',
      describeTwitterPublishError(error),
      { cause: error, data, headers, rateLimit, statusCode },
    );
  }

  if (isTwitterReplyRestrictionError(error)) {
    return new TwitterProviderError(
      'reply_restricted',
      describeTwitterPublishError(error),
      { cause: error, data, headers, rateLimit, statusCode: 403 },
    );
  }

  return error instanceof Error ? error : new Error(String(error));
}

/**
 * The reason X gave for rejecting a publish. twitter-api-v2 only appends X's
 * explanation to the error message when the body has an `errors` array, so a
 * duplicate-content 403, a 402 CreditsDepleted or an expired-token 401 reaches
 * the post as a bare "Request failed with code 403". The text X sent in
 * `data.detail` / `data.title` is added back so the owner can act on it, and
 * an out-of-credits account is named as such.
 */
export function describeTwitterPublishError(error: unknown): string {
  const message = readMessage(error);
  const detail = readProviderDetail(error);
  const described =
    !detail || message.includes(detail) ? message : `${message} - ${detail}`;
  return isTwitterCreditsDepletedError(error)
    ? `${X_CREDITS_DEPLETED_ERROR} (${described})`
    : described;
}
