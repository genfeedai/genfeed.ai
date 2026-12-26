import type { AnalyticsCollectionFailure } from '@genfeedai/contracts/interfaces';
import { readRecordOrNull } from '@genfeedai/utils/data/extract.util';

export const ANALYTICS_AUTHENTICATION_FAILED_CODE =
  'analytics.authentication_failed';
export const ANALYTICS_RATE_LIMITED_CODE = 'analytics.rate_limited';

function readStatus(error: unknown): number | null {
  const record = readRecordOrNull(error);
  const response = readRecordOrNull(record?.response);
  const candidates = [record?.status, record?.statusCode, response?.status];

  return (
    candidates.find(
      (candidate): candidate is number =>
        typeof candidate === 'number' && Number.isInteger(candidate),
    ) ?? null
  );
}

const AUTHORIZATION_PROVIDER_REASONS: ReadonlySet<string> = new Set([
  'authError',
  'invalid_grant',
  'invalid_token',
  'invalidCredentials',
  'unauthorized',
]);

/**
 * Provider reasons that mean the stored authorization is no longer usable,
 * whatever status carried them: an OAuth token endpoint answers a revoked
 * grant with HTTP 400 `invalid_grant`, which is not a malformed request.
 */
function hasAuthorizationProviderReason(error: unknown): boolean {
  const body = readRecordOrNull(
    readRecordOrNull(readRecordOrNull(error)?.response)?.data,
  );
  const nested = readRecordOrNull(body?.error);
  const reasons = [
    body?.error,
    nested?.status,
    ...(Array.isArray(nested?.errors)
      ? nested.errors.map((entry) => readRecordOrNull(entry)?.reason)
      : []),
  ];
  return reasons.some(
    (reason) =>
      typeof reason === 'string' && AUTHORIZATION_PROVIDER_REASONS.has(reason),
  );
}

/** Meta puts its own error code in the body, usually under HTTP 400. */
function readMetaErrorCode(error: unknown): number | null {
  const body = readRecordOrNull(
    readRecordOrNull(readRecordOrNull(error)?.response)?.data,
  );
  const nested = readRecordOrNull(body?.error);
  return nested?.type === 'OAuthException' && typeof nested.code === 'number'
    ? nested.code
    : null;
}

/** An expired login (190) or a missing permission. */
function isMetaAuthorizationCode(code: number | null): boolean {
  return (
    code !== null &&
    (code === 10 || code === 190 || (code >= 200 && code <= 299))
  );
}

/** App, user, Page and custom limits, then the Page and Instagram quotas. */
const META_RATE_LIMIT_CODES: ReadonlySet<number | null> = new Set([
  4, 17, 32, 613, 80001, 80002,
]);

export function classifyAnalyticsCollectionError(
  error: unknown,
  platform: string,
): AnalyticsCollectionFailure {
  const record = readRecordOrNull(error);
  const attributed = readRecordOrNull(record?.analyticsFailure);
  if (
    attributed &&
    typeof attributed.code === 'string' &&
    typeof attributed.message === 'string' &&
    typeof attributed.isRetryable === 'boolean'
  ) {
    return {
      code: attributed.code,
      isRetryable: attributed.isRetryable,
      message: attributed.message,
    };
  }

  const status = readStatus(error);
  const label = platform.trim() || 'Provider';
  const metaCode = readMetaErrorCode(error);

  if (
    status === 401 ||
    status === 403 ||
    hasAuthorizationProviderReason(error) ||
    isMetaAuthorizationCode(metaCode)
  ) {
    return {
      code: ANALYTICS_AUTHENTICATION_FAILED_CODE,
      isRetryable: false,
      message: `${label} analytics authorization must be refreshed.`,
    };
  }

  if (status === 404) {
    return {
      code: 'analytics.metrics_delayed',
      isRetryable: true,
      message: `${label} has not made analytics available yet.`,
    };
  }

  if (status === 429 || META_RATE_LIMIT_CODES.has(metaCode)) {
    return {
      code: ANALYTICS_RATE_LIMITED_CODE,
      isRetryable: true,
      message: `${label} analytics is temporarily rate limited.`,
    };
  }

  if (status !== null && status >= 500) {
    return {
      code: 'analytics.provider_unavailable',
      isRetryable: true,
      message: `${label} analytics is temporarily unavailable.`,
    };
  }

  return {
    code: 'analytics.collection_failed',
    isRetryable: true,
    message: `${label} analytics could not be collected.`,
  };
}

/** The network answered that the post does not exist. */
export function missingPostCollectionFailure(
  platform: string,
): AnalyticsCollectionFailure {
  return {
    code: 'analytics.post_missing',
    isRetryable: true,
    message: `${platform} could not find this post.`,
  };
}

export function delayedAnalyticsCollectionFailure(
  platform: string,
): AnalyticsCollectionFailure {
  const label = platform.trim() || 'Provider';
  return {
    code: 'analytics.metrics_delayed',
    isRetryable: true,
    message: `${label} has not made analytics available yet.`,
  };
}

/**
 * The provider has not produced analytics for the post yet. The post is marked
 * failed with `analytics.metrics_delayed`, which is retryable, and the next
 * collection tries again, so callers log it as a warning and still rethrow it.
 */
export class AnalyticsMetricsDelayedError extends Error {
  override readonly name = 'AnalyticsMetricsDelayedError';
}
