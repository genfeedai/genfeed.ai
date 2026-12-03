import { AnalyticsMetric } from '@genfeedai/contracts';
import type { IAnalytics } from '@genfeedai/contracts/interfaces';
import type { DateRange } from '@genfeedai/contracts/interfaces/utils/date.interface';
import type { IOrgLeaderboardItem } from '@genfeedai/services/analytics/analytics.service';
import { AnalyticsService } from '@genfeedai/services/analytics/analytics.service';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import { getPlaywrightAuthState } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useScopedQuery } from '@hooks/data/use-scoped-query/use-scoped-query';
import { useMemo } from 'react';

export interface ITimeSeriesDataPoint {
  date: string;
  views: number;
  likes: number;
}

export interface UseAdminStatsReturn {
  stats: IAnalytics | null;
  leaderboard: IOrgLeaderboardItem[];
  timeseries: ITimeSeriesDataPoint[];
  isError: boolean;
  isLoading: boolean;
  isRefreshing: boolean;
  refresh: () => Promise<void>;
}

/** Days of platform activity shown until a range is picked. */
const DEFAULT_ACTIVITY_DAYS = 7;

function toDateParam(date: Date): string {
  return date.toISOString().split('T')[0];
}

function activityWindow(range: DateRange | null): {
  endDate: string;
  startDate: string;
} {
  if (range?.startDate && range.endDate) {
    return {
      endDate: toDateParam(range.endDate),
      startDate: toDateParam(range.startDate),
    };
  }

  const endDate = new Date();
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - DEFAULT_ACTIVITY_DAYS);
  return { endDate: toDateParam(endDate), startDate: toDateParam(startDate) };
}

/** `range` is the page's date range; without one the last seven days show. */
export function useAdminStats(
  range: DateRange | null = null,
): UseAdminStatsReturn {
  const { endDate, startDate } = activityWindow(range);
  const { isLoaded, isSignedIn, orgId, sessionId, userId } = useAuthIdentity();
  const playwrightAuth = getPlaywrightAuthState();
  const effectiveIsLoaded = isLoaded || playwrightAuth?.isLoaded === true;
  const effectiveIsSignedIn = isSignedIn || playwrightAuth?.isSignedIn === true;
  const effectiveUserId = userId ?? playwrightAuth?.userId ?? null;
  const effectiveOrgId = orgId ?? playwrightAuth?.orgId ?? null;
  const shouldFetch =
    effectiveIsLoaded && effectiveIsSignedIn && !!effectiveUserId;
  const queryOwner = [
    effectiveUserId,
    sessionId ?? null,
    effectiveOrgId,
    EnvironmentService.apiEndpoint,
    shouldFetch,
  ];
  const getAnalyticsService = useAuthedService((token: string) =>
    AnalyticsService.getInstance(token),
  );

  const {
    data: statsData,
    isError: isErrorStats,
    isLoading: isLoadingStats,
    isFetching: isFetchingStats,
    refetch: refetchStats,
  } = useScopedQuery({
    enabled: !effectiveIsLoaded || effectiveIsSignedIn,
    isReady: shouldFetch,
    queryKey: ['admin-stats', ...queryOwner],
    queryFn: async ({ signal }) => {
      if (!shouldFetch) return null;
      signal.throwIfAborted();
      const service = await getAnalyticsService();
      signal.throwIfAborted();
      const result = await service.findAll();
      signal.throwIfAborted();
      return result;
    },
  });

  const {
    data: leaderboardData,
    isError: isErrorLeaderboard,
    isLoading: isLoadingLeaderboard,
    isFetching: isFetchingLeaderboard,
    refetch: refetchLeaderboard,
  } = useScopedQuery({
    enabled: !effectiveIsLoaded || effectiveIsSignedIn,
    isReady: shouldFetch,
    queryKey: ['admin-leaderboard', ...queryOwner],
    queryFn: async ({ signal }) => {
      if (!shouldFetch) return [];
      signal.throwIfAborted();
      const service = await getAnalyticsService();
      signal.throwIfAborted();
      const result = await service.getOrganizationsLeaderboard({
        limit: 5,
        sort: AnalyticsMetric.POSTS,
      });
      signal.throwIfAborted();
      return result;
    },
  });

  const {
    data: timeseriesData,
    isError: isErrorTimeseries,
    isLoading: isLoadingTimeseries,
    isFetching: isFetchingTimeseries,
    refetch: refetchTimeseries,
  } = useScopedQuery({
    enabled: !effectiveIsLoaded || effectiveIsSignedIn,
    isReady: shouldFetch,
    queryKey: ['admin-timeseries', ...queryOwner, startDate, endDate],
    queryFn: async ({ signal }) => {
      if (!shouldFetch) return [];
      signal.throwIfAborted();
      const service = await getAnalyticsService();
      signal.throwIfAborted();

      const result = await service.getTimeSeries({ endDate, startDate });
      signal.throwIfAborted();
      return result;
    },
  });

  const stats = useMemo(
    () =>
      shouldFetch
        ? ((statsData as IAnalytics | null | undefined) ?? null)
        : null,
    [shouldFetch, statsData],
  );

  const leaderboard = useMemo(
    () =>
      shouldFetch ? ((leaderboardData as IOrgLeaderboardItem[]) ?? []) : [],
    [leaderboardData, shouldFetch],
  );

  const timeseries = useMemo(() => {
    if (!shouldFetch || !timeseriesData || !Array.isArray(timeseriesData)) {
      return [];
    }

    return (timeseriesData as Array<Record<string, unknown>>).map((item) => {
      const platforms = [
        'youtube',
        'tiktok',
        'instagram',
        'twitter',
        'pinterest',
        'facebook',
        'linkedin',
      ];
      let totalViews = 0;
      let totalLikes = 0;

      platforms.forEach((platform) => {
        const platformData = item[platform] as
          | { views?: number; likes?: number }
          | undefined;
        if (platformData) {
          totalViews += platformData.views || 0;
          totalLikes += platformData.likes || 0;
        }
      });

      return {
        date: item.date as string,
        likes: totalLikes,
        views: totalViews,
      };
    });
  }, [shouldFetch, timeseriesData]);

  const isError =
    shouldFetch && (isErrorStats || isErrorLeaderboard || isErrorTimeseries);
  const isLoading =
    isLoadingStats || isLoadingLeaderboard || isLoadingTimeseries;
  const isRefreshing =
    shouldFetch &&
    ((isFetchingStats && !isLoadingStats) ||
      (isFetchingLeaderboard && !isLoadingLeaderboard) ||
      (isFetchingTimeseries && !isLoadingTimeseries));

  const refresh = async () => {
    if (!shouldFetch) return;
    await Promise.all([
      refetchStats(),
      refetchLeaderboard(),
      refetchTimeseries(),
    ]);
  };

  return {
    isError,
    isLoading,
    isRefreshing,
    leaderboard,
    refresh,
    stats,
    timeseries,
  };
}
