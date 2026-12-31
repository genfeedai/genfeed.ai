import { YOUTUBE_SPELLINGS } from '@api/action-origin/youtube-app-only.policy';
import { IS_YOUTUBE_DERIVED_METRICS_PERMITTED } from '@genfeedai/contracts/analytics';
import { Prisma } from '@genfeedai/prisma';

/**
 * Query filters for `areDerivedMetricsPermitted`. Reads that rank, average or
 * learn from a metric Genfeed calculates use these; reads of the platform's own
 * counters do not. They hold for every caller, unlike the app-only filters.
 */

/** `youtube` is the stored value: `'youtube'` for text, `'YOUTUBE'` for the enum. */
export function derivedMetricsWhere<V extends string>(
  youtube: V,
): { platform?: { not: V } } {
  return IS_YOUTUBE_DERIVED_METRICS_PERMITTED
    ? {}
    : { platform: { not: youtube } };
}

/** For `content_performance`, whose nullable platform holds either spelling. */
export function derivedPerformanceWhere(): {
  OR?: [{ platform: null }, { platform: { notIn: string[] } }];
} {
  return IS_YOUTUBE_DERIVED_METRICS_PERMITTED
    ? {}
    : {
        OR: [{ platform: null }, { platform: { notIn: YOUTUBE_SPELLINGS } }],
      };
}

/** A SQL condition on a platform column: true where a derived metric is allowed. */
export function derivedMetricsSql(column: string): Prisma.Sql {
  return IS_YOUTUBE_DERIVED_METRICS_PERMITTED
    ? Prisma.sql`TRUE`
    : Prisma.sql`lower(COALESCE((${Prisma.raw(column)})::text, '')) <> 'youtube'`;
}
