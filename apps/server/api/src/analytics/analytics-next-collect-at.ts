import type { AnalyticsCollectionFailure } from '@genfeedai/contracts/interfaces';
import { ANALYTICS_RATE_LIMITED_CODE } from './analytics-collection-state';

export const ANALYTICS_HOUR_MS = 60 * 60 * 1000;
export const ANALYTICS_SIX_HOURS_MS = 6 * ANALYTICS_HOUR_MS;
export const ANALYTICS_DAY_MS = 24 * ANALYTICS_HOUR_MS;
export const ANALYTICS_WEEK_MS = 7 * ANALYTICS_DAY_MS;
const ANALYTICS_MONTH_MS = 30 * ANALYTICS_DAY_MS;
export const ANALYTICS_RETRY_DELAY_MS = 30 * 60 * 1000;
/** Failures in a row, about four days of them, before a post is asked weekly. */
export const ANALYTICS_FAILURE_LIMIT = 10;

export interface AnalyticsRetrySchedule {
  analyticsFailureCount: number;
  analyticsNextCollectAt: Date;
}

/**
 * Age-decayed next collect time. Recent posts stay on the hourly cadence;
 * older lifetime content is visited less often so producer work stays O(due).
 */
export function computeAnalyticsNextCollectAt(
  collectedAt: Date,
  publishedAt?: Date | null,
): Date {
  const publishedAtMs = publishedAt?.getTime();
  const collectedAtMs = collectedAt.getTime();
  const ageMs =
    publishedAtMs === undefined
      ? 0
      : Math.max(0, collectedAtMs - publishedAtMs);

  if (ageMs < ANALYTICS_DAY_MS) {
    return new Date(collectedAtMs + ANALYTICS_HOUR_MS);
  }
  if (ageMs < ANALYTICS_WEEK_MS) {
    return new Date(collectedAtMs + ANALYTICS_SIX_HOURS_MS);
  }
  if (ageMs < ANALYTICS_MONTH_MS) {
    return new Date(collectedAtMs + ANALYTICS_DAY_MS);
  }
  return new Date(collectedAtMs + ANALYTICS_WEEK_MS);
}

/**
 * When to ask again after a failure, and how many failures in a row that makes.
 *
 * The wait doubles from 30 minutes to a day, then becomes weekly at the limit.
 * Only a collection that was due counts, so a repeated job or a manual refresh
 * cannot use up the limit. A failure that needs the account reconnected says
 * nothing about the post: it is not counted and waits for the reconnect. A rate
 * limit is shared by the whole account, so it never reaches the limit alone.
 */
export function computeAnalyticsRetry(
  schedule: AnalyticsRetrySchedule,
  failedAt: Date,
  failure: Pick<AnalyticsCollectionFailure, 'code' | 'isRetryable'>,
): AnalyticsRetrySchedule {
  const { analyticsFailureCount, analyticsNextCollectAt } = schedule;
  const failedAtMs = failedAt.getTime();
  if (!failure.isRetryable) {
    return {
      analyticsFailureCount,
      analyticsNextCollectAt: new Date(failedAtMs + ANALYTICS_WEEK_MS),
    };
  }
  if (analyticsFailureCount > 0 && analyticsNextCollectAt > failedAt) {
    return { analyticsFailureCount, analyticsNextCollectAt };
  }

  const failureCount =
    failure.code === ANALYTICS_RATE_LIMITED_CODE &&
    analyticsFailureCount < ANALYTICS_FAILURE_LIMIT
      ? Math.min(analyticsFailureCount + 1, ANALYTICS_FAILURE_LIMIT - 1)
      : analyticsFailureCount + 1;
  const delayMs =
    failureCount >= ANALYTICS_FAILURE_LIMIT
      ? ANALYTICS_WEEK_MS
      : Math.min(
          ANALYTICS_RETRY_DELAY_MS * 2 ** (failureCount - 1),
          ANALYTICS_DAY_MS,
        );
  return {
    analyticsFailureCount: failureCount,
    analyticsNextCollectAt: new Date(failedAtMs + delayMs),
  };
}
