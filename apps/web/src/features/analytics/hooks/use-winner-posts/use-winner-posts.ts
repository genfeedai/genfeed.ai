import { useAnalyticsContext } from '@genfeedai/contexts/analytics/analytics-context';
import type { WhatWorkedFormat } from '@genfeedai/contracts/constants';
import type { IWinnerPost } from '@genfeedai/contracts/interfaces';
import { AnalyticsService } from '@genfeedai/services/analytics/analytics.service';
import { getDateRangeKeys } from '@helpers/utils/date-range.util';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useScopedQuery } from '@hooks/data/use-scoped-query/use-scoped-query';
import { useMemo } from 'react';

export interface UseWinnerPostsOptions {
  brandId?: string;
  format?: WhatWorkedFormat;
  isEnabled?: boolean;
  limit?: number;
  platform?: string;
}

/**
 * #5502 own posts published in the analytics range that beat their account
 * baseline on any signal (`GET /analytics/winners`), strongest first.
 */
export function useWinnerPosts(options: UseWinnerPostsOptions = {}) {
  const { brandId, format, isEnabled = true, limit = 50, platform } = options;
  const { dateRange, refreshTrigger } = useAnalyticsContext();
  const getAnalyticsService = useAuthedService((token: string) =>
    AnalyticsService.getInstance(token),
  );
  const { endDateKey, startDateKey } = useMemo(
    () => getDateRangeKeys(dateRange),
    [dateRange],
  );

  const { data, error, isLoading, refetch } = useScopedQuery({
    // Without a date range there are no winners to rank.
    enabled: isEnabled && Boolean(startDateKey && endDateKey),
    queryFn: async (): Promise<IWinnerPost[]> => {
      const service = await getAnalyticsService();
      return await service.getWinners({
        endDate: endDateKey,
        limit,
        startDate: startDateKey,
        ...(brandId && { brandId }),
        ...(format && { format }),
        ...(platform && { platform }),
      });
    },
    queryKey: [
      'analytics-winners',
      startDateKey,
      endDateKey,
      limit,
      brandId,
      format,
      platform,
      refreshTrigger,
    ],
  });

  return {
    error,
    isLoading,
    refetch,
    winners: data ?? [],
  };
}
