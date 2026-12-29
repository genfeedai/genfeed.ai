'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import type { IBillingAccountSnapshot } from '@genfeedai/contracts/interfaces';
import { BillingAccountsService } from '@genfeedai/services/billing/billing-accounts.service';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  type ReadGate,
  useScopedQuery,
} from '@hooks/data/use-scoped-query/use-scoped-query';

export function useBillingAccount({
  enabled = true,
}: Pick<ReadGate, 'enabled'> = {}) {
  const { organizationId } = useBrand();
  const getService = useAuthedService((token: string) =>
    BillingAccountsService.getInstance(token),
  );

  const { data, isLoading, error, refetch } = useScopedQuery({
    enabled,
    isReady: Boolean(organizationId),
    queryFn: async () => {
      const service = await getService();
      return service.getCurrent();
    },
    queryKey: ['billing-account', organizationId],
    staleTime: 30_000,
  });

  return {
    account: (data ?? null) as IBillingAccountSnapshot | null,
    error,
    isLoading,
    refresh: refetch,
  };
}
