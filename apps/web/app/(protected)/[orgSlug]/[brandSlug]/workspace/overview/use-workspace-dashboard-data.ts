import { useAnalyticsContext } from '@contexts/analytics/analytics-context';
import { AnalyticsMetric, PageScope } from '@genfeedai/contracts';
import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import type {
  DashboardPresetData,
  IPlatformComparison,
  ITimeSeriesApiDataPoint,
} from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { stripHtmlToPlainText } from '@helpers/security/strip-html.helper';
import { getDateRangeKeys } from '@helpers/utils/date-range.util';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { AnalyticsService } from '@services/analytics/analytics.service';
import { useMemo } from 'react';
import { useAnalytics } from '@/hooks/data/analytics/use-analytics/use-analytics';
import { useLeaderboards } from '@/hooks/data/analytics/use-leaderboards/use-leaderboards';
import {
  type TopPostData,
  useTopPosts,
} from '@/hooks/data/analytics/use-top-posts/use-top-posts';

function readFiniteNumber(
  source: Record<string, unknown>,
  key: string,
): number {
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function readEngagement(metrics: Record<string, unknown>): number {
  return (
    readFiniteNumber(metrics, 'likes') +
    readFiniteNumber(metrics, 'comments') +
    readFiniteNumber(metrics, 'shares') +
    readFiniteNumber(metrics, 'saves')
  );
}

function toDashboardRows(
  rows: readonly object[],
): Array<Record<string, unknown>> {
  return rows.map((row) => Object.fromEntries(Object.entries(row)));
}

const TIME_SERIES_PLATFORM_KEYS = [
  'facebook',
  'instagram',
  'linkedin',
  'medium',
  'pinterest',
  'reddit',
  'tiktok',
  'twitter',
  'youtube',
] as const satisfies ReadonlyArray<keyof ITimeSeriesApiDataPoint>;

export function normalizeTimeSeries(
  value: unknown,
): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((row) => {
    if (!isRecord(row) || typeof row.date !== 'string') {
      return [];
    }

    const platformMetrics = TIME_SERIES_PLATFORM_KEYS.flatMap((platform) => {
      const metrics = row[platform];
      return isRecord(metrics) ? [{ metrics, platform }] : [];
    });
    const views = platformMetrics.reduce(
      (total, { metrics }) => total + readFiniteNumber(metrics, 'views'),
      0,
    );
    const totalEngagement = platformMetrics.reduce(
      (total, { metrics }) => total + readEngagement(metrics),
      0,
    );
    const rated = platformMetrics.filter(({ platform }) =>
      areDerivedMetricsPermitted(platform),
    );
    const ratedViews = rated.reduce(
      (total, { metrics }) => total + readFiniteNumber(metrics, 'views'),
      0,
    );
    const ratedEngagement = rated.reduce(
      (total, { metrics }) => total + readEngagement(metrics),
      0,
    );

    return [
      {
        date: row.date,
        engagementRate:
          ratedViews > 0 ? (ratedEngagement / ratedViews) * 100 : 0,
        totalEngagement,
        views,
        ...Object.fromEntries(
          platformMetrics.map(({ metrics, platform }) => [
            platform,
            readFiniteNumber(metrics, 'views'),
          ]),
        ),
      },
    ];
  });
}

export function normalizePlatformComparison(
  rows: readonly IPlatformComparison[],
): Array<Record<string, unknown>> {
  return rows.map((row) => ({
    ...row,
    engagement: row.totalEngagement,
    posts: row.postCount,
  }));
}

export function normalizeTopPosts(
  posts: readonly TopPostData[],
): Array<Record<string, unknown>> {
  return posts.map((post) => ({
    engagement: post.totalEngagement,
    id: post.postId,
    platform: post.platform,
    ...(post.label || post.description
      ? { title: post.label || stripHtmlToPlainText(post.description) }
      : {}),
    ...(post.thumbnailUrl ? { thumbnail: post.thumbnailUrl } : {}),
    views: post.totalViews,
  }));
}

export function useWorkspaceDashboardData(brandId: string) {
  const { dateRange, refreshTrigger } = useAnalyticsContext();
  const { endDateKey, startDateKey } = useMemo(
    () => getDateRangeKeys(dateRange),
    [dateRange],
  );
  const { analytics, isLoading: isAnalyticsLoading } = useAnalytics({
    autoLoad: true,
    endDate: endDateKey ?? undefined,
    scope: PageScope.BRAND,
    scopeId: brandId,
    startDate: startDateKey ?? undefined,
  });
  const { brandsLeaderboard, isLeaderboardLoading, orgsLeaderboard } =
    useLeaderboards({
      dateRange,
      refreshTrigger,
      scope: PageScope.BRAND,
    });
  const { isLoading: isTopPostsLoading, topPosts } = useTopPosts({
    brandId,
    limit: 10,
    metric: AnalyticsMetric.VIEWS,
  });
  const hasDateRange = Boolean(startDateKey && endDateKey);
  const { data: platformComparisonData = [], isLoading: isPlatformLoading } =
    useAuthedQuery({
      enabled: hasDateRange,
      isReady: Boolean(brandId),
      queryFn: async (service: AnalyticsService) =>
        normalizePlatformComparison(
          await service.getPlatformComparison({
            brandId,
            endDate: endDateKey ?? undefined,
            startDate: startDateKey ?? undefined,
          }),
        ),
      queryKey: [
        'dashboard-layout-platform-comparison',
        brandId,
        startDateKey,
        endDateKey,
      ],
      refreshKey: refreshTrigger,
      service: (token: string) => AnalyticsService.getInstance(token),
    });
  const { data: timeSeriesData = [], isLoading: isTimeseriesLoading } =
    useAuthedQuery({
      enabled: hasDateRange,
      isReady: Boolean(brandId),
      queryFn: async (service: AnalyticsService) =>
        normalizeTimeSeries(
          await service.getTimeSeries({
            brandId,
            endDate: endDateKey ?? undefined,
            startDate: startDateKey ?? undefined,
          }),
        ),
      queryKey: [
        'dashboard-layout-timeseries',
        brandId,
        startDateKey,
        endDateKey,
      ],
      refreshKey: refreshTrigger,
      service: (token: string) => AnalyticsService.getInstance(token),
    });

  const bundle = useMemo<DashboardPresetData>(
    () => ({
      analytics,
      brandLeaderboard: toDashboardRows(brandsLeaderboard),
      organizationLeaderboard: toDashboardRows(orgsLeaderboard),
      platformComparisonData,
      timeSeriesData,
      topPosts: normalizeTopPosts(topPosts),
    }),
    [
      analytics,
      brandsLeaderboard,
      orgsLeaderboard,
      platformComparisonData,
      timeSeriesData,
      topPosts,
    ],
  );

  return {
    bundle,
    isLoading:
      isAnalyticsLoading ||
      isLeaderboardLoading ||
      isPlatformLoading ||
      isTimeseriesLoading ||
      isTopPostsLoading,
  };
}
