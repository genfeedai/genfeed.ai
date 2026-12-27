'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import type { ICostReportQuery } from '@genfeedai/contracts/interfaces/billing';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { CostsService } from '@services/billing/costs.service';
import { useCallback, useMemo, useState } from 'react';
import { useUsageFilters } from '@/features/settings/cost-usage/usage-filters.context';

export const USAGE_PAGE_SIZE = 25;

export interface UsagePageProps {
  /** Set in a brand's settings: the report covers that brand only. */
  lockedBrandId?: string;
}

/** The period and brand a usage page reports on, and the service that reads it. */
export function useUsageReport({ lockedBrandId }: UsagePageProps) {
  const { brands, isReady, organizationId } = useBrand();
  const { brandId: pickedBrandId, rangeDays } = useUsageFilters();
  // A brand picked in one organization means nothing in the next.
  const brandId =
    lockedBrandId ??
    (brands.some(({ id }) => id === pickedBrandId) ? pickedBrandId : '');
  const query = useMemo<ICostReportQuery>(() => {
    const to = new Date();
    return {
      from: new Date(to.getTime() - rangeDays * 86_400_000).toISOString(),
      to: to.toISOString(),
      ...(brandId ? { brandId } : {}),
    };
  }, [brandId, rangeDays]);
  const getCostsService = useAuthedService(
    useCallback((token: string) => CostsService.getInstance(token), []),
  );

  return {
    canLoad: isReady,
    getCostsService,
    organizationId,
    query,
    scope: `${organizationId}:${brandId}:${rangeDays}`,
  };
}

/** The open page of a list, back at the first one when its scope changes. */
export function useUsageListPage(scope: string) {
  const [state, setState] = useState({ page: 1, scope });
  const page = state.scope === scope ? state.page : 1;

  return {
    page,
    range: { limit: USAGE_PAGE_SIZE, skip: (page - 1) * USAGE_PAGE_SIZE },
    setPage: (next: number) => setState({ page: next, scope }),
  };
}
