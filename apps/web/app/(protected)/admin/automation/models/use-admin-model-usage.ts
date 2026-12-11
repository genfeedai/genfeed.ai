'use client';

import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { AdminModelPricingService } from '@services/admin/model-pricing.service';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { ModelsListUsage } from '@/features/models/props/models.props';

export const ADMIN_MODEL_USAGE_QUERY_KEY = ['admin-model-usage'] as const;

/** Runs and vendor cost per platform model over the last `periodDays` days. */
export function useAdminModelUsage(periodDays: number): ModelsListUsage | null {
  const getService = useAuthedService((token: string) =>
    AdminModelPricingService.getInstance(token),
  );
  const { data } = useQuery({
    queryKey: [...ADMIN_MODEL_USAGE_QUERY_KEY, periodDays],
    queryFn: async ({ signal }) =>
      (await getService()).getUsage(periodDays, signal),
    // The same IP-restricted superadmin surface as the pricing report.
    retry: false,
  });
  return useMemo(
    () =>
      data
        ? {
            byModelId: new Map(data.rows.map((row) => [row.id, row])),
            periodDays: data.periodDays,
          }
        : null,
    [data],
  );
}
