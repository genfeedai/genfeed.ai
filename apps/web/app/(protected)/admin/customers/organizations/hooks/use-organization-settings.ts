import type { IOrganizationSetting } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useScopedQuery } from '@hooks/data/use-scoped-query/use-scoped-query';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { OrganizationSettingsChange } from '@/features/admin/props/customer-settings.props';
import { useSaveQueue } from '@/hooks/utils/use-save-queue/use-save-queue';

/**
 * One organization's settings, for staff. A change shows at once and saves in
 * order. When a save fails the change is dropped, so the row is back to the
 * stored value, and an error says so.
 */
export function useOrganizationSettings(organizationId: string) {
  const translate = useTranslations('pages.adminOrganizationReleases');
  const getOrganizationsService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );
  const { enqueueSave } = useSaveQueue();
  // Changes being saved, oldest first, shown over the stored settings.
  const [pending, setPending] = useState<readonly OrganizationSettingsChange[]>(
    [],
  );

  const {
    data: stored = null,
    error,
    isFetching,
    refetch,
  } = useScopedQuery<IOrganizationSetting>({
    queryKey: ['organization-settings', organizationId],
    queryFn: async () => {
      const service = await getOrganizationsService();
      return service.getSettings(organizationId);
    },
  });

  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (error) {
      logger.error('GET /organizations/:id/settings failed', error);
    }
  }, [error]);

  const settings = useMemo<IOrganizationSetting | null>(
    () => stored && Object.assign({}, stored, ...pending),
    [pending, stored],
  );

  const saveSettings = useCallback(
    async (change: OrganizationSettingsChange): Promise<void> => {
      setPending((current) => [...current, change]);
      await enqueueSave(async () => {
        try {
          const service = await getOrganizationsService();
          await service.patchSettings(organizationId, change);
        } catch (saveError) {
          logger.error(
            `PATCH /organizations/${organizationId}/settings failed`,
            saveError,
          );
          NotificationsService.getInstance().error(
            getJsonApiErrorMessage(saveError, translate('saveFailed')),
          );
        }
        // Saved or not, the stored settings are the truth again.
        await refetch();
        setPending((current) => current.filter((entry) => entry !== change));
      });
    },
    [enqueueSave, getOrganizationsService, organizationId, refetch, translate],
  );

  return { error, isFetching, refetch, saveSettings, settings };
}
