'use client';

import { PageScope } from '@genfeedai/contracts';
import type {
  DateRange,
  ITimeSeriesApiDataPoint,
} from '@genfeedai/contracts/interfaces';
import { AnalyticsService } from '@genfeedai/services/analytics/analytics.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { createCacheKey } from '@helpers/data/cache/cache.helper';
import {
  getDateRangeKeys,
  getDateRangeWithDefaults,
} from '@helpers/utils/date-range.util';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useCallback, useMemo } from 'react';
import { createWorkspaceLocalStorageCache } from '@/lib/device-stores/device-store-scope';
import type { PlatformTimeSeriesDataPoint } from '@/props/analytics/charts.props';

const TIMESERIES_CACHE_TTL_MS = 15 * 60 * 1000;

const TIMESERIES_CACHE =
  typeof window !== 'undefined'
    ? createWorkspaceLocalStorageCache<PlatformTimeSeriesDataPoint[]>(
        'analytics:timeseries:',
      )
    : null;

const TIMESERIES_CACHE_META =
  typeof window !== 'undefined'
    ? createWorkspaceLocalStorageCache<string>('analytics:timeseries:meta:')
    : null;

const NO_POINTS: PlatformTimeSeriesDataPoint[] = [];

export interface UseTimeseriesOptions {
  scope: PageScope;
  dateRange: DateRange;
  platform?: string;
  credentialId?: string;
  /** Changes on the analytics Refresh: re-reads in the background. */
  refreshTrigger?: number;
}

export interface UseTimeseriesReturn {
  timeseriesData: PlatformTimeSeriesDataPoint[];
  isTimeseriesLoading: boolean;
  isTimeseriesUsingCache: boolean;
  timeseriesCachedAt: string | null;
  fetchTimeseries: () => Promise<void>;
}

/** One read. When the API fails, the last saved copy stands in for it. */
interface TimeseriesRead {
  cachedAt: string | null;
  isSavedCopy: boolean;
  points: PlatformTimeSeriesDataPoint[];
}

function toPlatformPoints(data: unknown): PlatformTimeSeriesDataPoint[] {
  const items = Array.isArray(data) ? (data as ITimeSeriesApiDataPoint[]) : [];
  return items.map((item) => ({
    ...Object.fromEntries(
      Object.entries(item).flatMap(([platform, metrics]) =>
        typeof metrics === 'object' && metrics !== null
          ? [[platform, metrics.views ?? null]]
          : [],
      ),
    ),
    date: item.date,
    facebook: item.facebook?.views ?? null,
    instagram: item.instagram?.views ?? null,
    linkedin: item.linkedin?.views ?? null,
    medium: item.medium?.views ?? null,
    pinterest: item.pinterest?.views ?? null,
    reddit: item.reddit?.views ?? null,
    tiktok: item.tiktok?.views ?? null,
    twitter: item.twitter?.views ?? null,
    youtube: item.youtube?.views ?? null,
  }));
}

export function useTimeseries({
  dateRange,
  refreshTrigger,
  scope,
  platform,
  credentialId,
}: UseTimeseriesOptions): UseTimeseriesReturn {
  const { brandId, organizationId } = useCollectionScope();
  const scopedBrandId = scope === PageScope.BRAND ? brandId : undefined;

  const { endDateKey, startDateKey } = useMemo(
    () => getDateRangeKeys(dateRange),
    [dateRange],
  );

  const savedCopyKey = createCacheKey(
    'timeseries',
    organizationId ?? 'none',
    scope,
    brandId ?? 'none',
    startDateKey ?? 'none',
    endDateKey ?? 'none',
    platform ?? 'all',
    credentialId ?? 'all',
  );

  const query = useAuthedQuery({
    queryFn: async (service: AnalyticsService): Promise<TimeseriesRead> => {
      try {
        const { startDate, endDate } = getDateRangeWithDefaults(
          dateRange.startDate ?? undefined,
          dateRange.endDate ?? undefined,
        );
        const points = toPlatformPoints(
          await service.getTimeSeries({
            ...(scopedBrandId ? { brandId: scopedBrandId } : {}),
            ...(scope !== PageScope.SUPERADMIN && organizationId
              ? { organizationId }
              : {}),
            endDate,
            startDate,
            platform,
            credentialId,
          }),
        );
        TIMESERIES_CACHE?.set(savedCopyKey, points, TIMESERIES_CACHE_TTL_MS);
        TIMESERIES_CACHE_META?.set(
          savedCopyKey,
          new Date().toISOString(),
          TIMESERIES_CACHE_TTL_MS,
        );
        return { cachedAt: null, isSavedCopy: false, points };
      } catch (error) {
        logger.error('Failed to fetch timeseries', error);
        const saved = TIMESERIES_CACHE?.get(savedCopyKey) ?? [];
        if (saved.length === 0) {
          return { cachedAt: null, isSavedCopy: false, points: NO_POINTS };
        }
        return {
          cachedAt: TIMESERIES_CACHE_META?.get(savedCopyKey) ?? null,
          isSavedCopy: true,
          points: saved,
        };
      }
    },
    queryKey: [
      'analytics',
      'timeseries',
      organizationId ?? null,
      scope,
      scopedBrandId ?? null,
      startDateKey,
      endDateKey,
      platform,
      credentialId,
    ],
    refreshKey: refreshTrigger,
    service: (token: string) => AnalyticsService.getInstance(token),
  });

  const { refetch } = query;
  const fetchTimeseries = useCallback(async () => {
    await refetch();
  }, [refetch]);

  return {
    fetchTimeseries,
    isTimeseriesLoading: query.isLoading,
    isTimeseriesUsingCache: query.data?.isSavedCopy ?? false,
    timeseriesCachedAt: query.data?.cachedAt ?? null,
    timeseriesData: query.data?.points ?? NO_POINTS,
  };
}
