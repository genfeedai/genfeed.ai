import type { IOrganizationSetting } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useScopedQuery } from '@hooks/data/use-scoped-query/use-scoped-query';
import { logger } from '@services/core/logger.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import { useCallback, useEffect, useState } from 'react';

export function useOrganizationSettings(organizationId: string | null) {
  const getOrganizationsService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );

  const [isUpdating, setIsUpdating] = useState(false);

  const {
    data: settings = null,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useScopedQuery<IOrganizationSetting | null>({
    queryKey: ['organization-settings', organizationId],
    queryFn: async () => {
      if (!organizationId) {
        throw new Error('Organization ID is required');
      }
      const service = await getOrganizationsService();
      return service.getSettings(organizationId);
    },
    // The settings editor stays idle until an organization is selected.
    enabled: !!organizationId,
  });

  const isRefreshing = isFetching && !isLoading;

  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (error) {
      logger.error('GET /organizations/:id/settings failed', error);
    }
  }, [error]);

  const refresh = useCallback(async () => {
    await refetch();
  }, [refetch]);

  const updateSettings = useCallback(
    async (data: Partial<IOrganizationSetting>): Promise<void> => {
      if (!organizationId) {
        throw new Error('Organization ID is required');
      }

      setIsUpdating(true);
      const url = `PATCH /organizations/${organizationId}/settings`;

      try {
        const service = await getOrganizationsService();
        await service.patchSettings(organizationId, data);
        logger.info(`${url} success`);
        await refresh();
      } catch (err) {
        logger.error(`${url} failed`, err);
        throw err;
      } finally {
        setIsUpdating(false);
      }
    },
    [organizationId, getOrganizationsService, refresh],
  );

  return {
    error,
    isLoading,
    isRefreshing,
    isUpdating,
    refresh,
    settings,
    updateSettings,
  };
}
