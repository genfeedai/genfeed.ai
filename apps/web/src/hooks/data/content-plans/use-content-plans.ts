'use client';

import { EMPTY_PAGE_TOTALS } from '@genfeedai/contracts/constants';
import type {
  IContentPlan,
  IPageTotals,
} from '@genfeedai/contracts/interfaces';
import { ContentPlansService } from '@genfeedai/services/content/content-plans.service';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import {
  type ReadGate,
  useScopedQuery,
} from '@hooks/data/use-scoped-query/use-scoped-query';

export interface UseContentPlansOptions extends ReadGate {
  brandId?: string;
  /** Page size; only meaningful together with `page`. */
  limit?: number;
  /** 1-based server page; the API's default page size applies without it. */
  page?: number;
}

export interface UseContentPlansReturn {
  plans: IContentPlan[];
  pageTotals: IPageTotals;
  isLoading: boolean;
  refresh: () => Promise<void>;
}

export function useContentPlans(
  options: UseContentPlansOptions = {},
): UseContentPlansReturn {
  const { getToken } = useAuthIdentity();
  const isScopeReady = (options.isReady ?? true) && Boolean(options.brandId);
  const isEnabled = (options.enabled ?? true) && isScopeReady;

  const {
    data: plansPage,
    isLoading,
    refetch,
  } = useScopedQuery({
    enabled: options.enabled,
    isReady: isScopeReady,
    queryFn: async ({ signal }) => {
      const token = await resolveAuthToken(getToken);
      if (!token || !options.brandId) return null;

      const service = ContentPlansService.getInstance(token);
      return service.list(
        options.brandId,
        { limit: options.limit, page: options.page },
        signal,
      );
    },
    queryKey: ['content-plans', options.brandId, options.page, options.limit],
  });

  return {
    isLoading,
    plans: plansPage?.items ?? [],
    pageTotals: plansPage
      ? { totalDocs: plansPage.total, totalPages: plansPage.totalPages }
      : EMPTY_PAGE_TOTALS,
    refresh: async () => {
      if (!isEnabled) {
        return;
      }
      await refetch();
    },
  };
}
