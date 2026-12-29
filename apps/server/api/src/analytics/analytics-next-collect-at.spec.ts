import { ANALYTICS_FAILURE_LIMIT } from '@genfeedai/contracts/constants';
import {
  ANALYTICS_DAY_MS,
  ANALYTICS_HOUR_MS,
  ANALYTICS_SIX_HOURS_MS,
  ANALYTICS_WEEK_MS,
  computeAnalyticsNextCollectAt,
  computeAnalyticsRetry,
} from './analytics-next-collect-at';

describe('computeAnalyticsNextCollectAt', () => {
  const collectedAt = new Date('2026-08-12T12:00:00.000Z');

  it('schedules hourly collection for posts younger than a day', () => {
    const publishedAt = new Date(collectedAt.getTime() - 2 * ANALYTICS_HOUR_MS);

    expect(computeAnalyticsNextCollectAt(collectedAt, publishedAt)).toEqual(
      new Date(collectedAt.getTime() + ANALYTICS_HOUR_MS),
    );
  });

  it('schedules a 6-hour cadence during the first week', () => {
    const publishedAt = new Date(collectedAt.getTime() - 3 * ANALYTICS_DAY_MS);

    expect(computeAnalyticsNextCollectAt(collectedAt, publishedAt)).toEqual(
      new Date(collectedAt.getTime() + ANALYTICS_SIX_HOURS_MS),
    );
  });

  it('schedules a daily cadence during the first month', () => {
    const publishedAt = new Date(collectedAt.getTime() - 14 * ANALYTICS_DAY_MS);

    expect(computeAnalyticsNextCollectAt(collectedAt, publishedAt)).toEqual(
      new Date(collectedAt.getTime() + ANALYTICS_DAY_MS),
    );
  });

  it('schedules a weekly cadence for older posts', () => {
    const publishedAt = new Date(collectedAt.getTime() - 60 * ANALYTICS_DAY_MS);

    expect(computeAnalyticsNextCollectAt(collectedAt, publishedAt)).toEqual(
      new Date(collectedAt.getTime() + ANALYTICS_WEEK_MS),
    );
  });

  it('treats a missing publishedAt as a new post', () => {
    expect(computeAnalyticsNextCollectAt(collectedAt)).toEqual(
      new Date(collectedAt.getTime() + ANALYTICS_HOUR_MS),
    );
  });
});

describe('computeAnalyticsRetry', () => {
  const START = new Date('2026-08-12T12:00:00.000Z');
  const REJECTED = { code: 'analytics.collection_failed', isRetryable: true };
  const RATE_LIMITED = { code: 'analytics.rate_limited', isRetryable: true };
  const LOGIN_EXPIRED = {
    code: 'analytics.authentication_failed',
    isRetryable: false,
  };
  const healthy = { analyticsFailureCount: 0, analyticsNextCollectAt: START };

  /** Fails every time it is due; returns the waits, in hours. */
  function failEachTimeDue(failure: typeof REJECTED, times: number) {
    let schedule = healthy;
    const hours: number[] = [];
    for (let i = 0; i < times; i++) {
      const failedAt = schedule.analyticsNextCollectAt;
      schedule = computeAnalyticsRetry(schedule, failedAt, failure);
      hours.push(
        (schedule.analyticsNextCollectAt.getTime() - failedAt.getTime()) /
          ANALYTICS_HOUR_MS,
      );
    }
    return { hours, schedule };
  }

  it('waits longer after each failure, then asks weekly', () => {
    const { hours, schedule } = failEachTimeDue(REJECTED, 11);

    expect(hours).toEqual([0.5, 1, 2, 4, 8, 16, 24, 24, 24, 168, 168]);
    expect(schedule.analyticsFailureCount).toBe(11);
  });

  it('takes about four days to reach the limit', () => {
    const { schedule } = failEachTimeDue(REJECTED, ANALYTICS_FAILURE_LIMIT - 1);

    const days =
      (schedule.analyticsNextCollectAt.getTime() - START.getTime()) /
      ANALYTICS_DAY_MS;
    expect(days).toBeGreaterThan(4);
    expect(days).toBeLessThan(5);
  });

  it('counts a repeated failure once until the next collection is due', () => {
    const first = computeAnalyticsRetry(healthy, START, REJECTED);
    const again = new Date(START.getTime() + 5_000);

    expect(computeAnalyticsRetry(first, again, REJECTED)).toEqual(first);
  });

  it('counts the first failure of a post that was not due yet', () => {
    const notDue = {
      analyticsFailureCount: 0,
      analyticsNextCollectAt: new Date(START.getTime() + ANALYTICS_WEEK_MS),
    };

    expect(computeAnalyticsRetry(notDue, START, REJECTED)).toEqual({
      analyticsFailureCount: 1,
      analyticsNextCollectAt: new Date(START.getTime() + ANALYTICS_HOUR_MS / 2),
    });
  });

  it('never reaches the limit through rate limits alone', () => {
    const { hours, schedule } = failEachTimeDue(RATE_LIMITED, 20);

    expect(schedule.analyticsFailureCount).toBe(ANALYTICS_FAILURE_LIMIT - 1);
    expect(hours.at(-1)).toBe(24);
  });

  it('does not count an account failure, and waits for the reconnect', () => {
    const failing = { analyticsFailureCount: 4, analyticsNextCollectAt: START };

    expect(computeAnalyticsRetry(failing, START, LOGIN_EXPIRED)).toEqual({
      analyticsFailureCount: 4,
      analyticsNextCollectAt: new Date(START.getTime() + ANALYTICS_WEEK_MS),
    });
  });
});
