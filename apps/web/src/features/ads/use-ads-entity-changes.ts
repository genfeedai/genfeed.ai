import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import type { UpdateAdSetInput } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { AdsGatewayService } from '@services/ads/ads-gateway.service';
import type { AdsAccountScope } from '@services/ads/ads-gateway.types';
import {
  getJsonApiErrorMember,
  getJsonApiErrorMessage,
} from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { formatAdMoney } from '@/features/ads/ads-manager.helpers';
import type {
  AdsEntityLevel,
  AdsEntityRow,
} from '@/features/ads/props/ads-manager.props';
import type { AdsBudgetRecommendation } from '@/features/ads/props/ads-recommendations.props';

const UPDATE_METHODS = {
  ad: 'updateAd',
  adset: 'updateAdSet',
  campaign: 'updateCampaign',
} as const;

/** Changes to one ad account. Pause and budget ask before they act. */
export function useAdsEntityChanges(scope: AdsAccountScope) {
  const translate = useTranslations('pages.adsManager');
  const locale = useLocale();
  const { openConfirm } = useConfirmModal();
  const queryClient = useQueryClient();
  const getService = useAuthedService((token: string) =>
    AdsGatewayService.getInstance(token),
  );

  async function update(
    level: AdsEntityLevel,
    id: string,
    changes: UpdateAdSetInput,
  ): Promise<void> {
    try {
      const service = await getService();
      await service[UPDATE_METHODS[level]](scope, id, changes);
    } finally {
      // Also after a failure: a lost answer does not mean a lost change.
      void queryClient.invalidateQueries({
        queryKey: [
          'ads-manager',
          scope.platform,
          scope.credentialId,
          scope.adAccountId,
        ],
      });
    }
  }

  function pause(level: AdsEntityLevel, { id, name }: AdsEntityRow): void {
    openConfirm({
      cancelLabel: translate('pause.cancel'),
      confirmLabel: translate('pause.confirm'),
      label: translate('pause.title', { name }),
      message: translate(`pause.${level}`, {
        manager: translate(`managers.${scope.platform}`),
      }),
      onConfirm: async () => {
        try {
          await update(level, id, { status: 'PAUSED' });
          NotificationsService.getInstance().success(
            translate('pause.success', { name }),
          );
        } catch (error) {
          logger.error('Failed to pause an ad platform item', error);
          NotificationsService.getInstance().error(
            getJsonApiErrorMessage(error, translate('pause.error', { name })),
          );
        }
      },
    });
  }

  /** The platform is only changed while it still holds the amount shown. */
  function changeDailyBudget(
    { from, kind, level, row: { id, name }, to }: AdsBudgetRecommendation,
    currency: string,
  ): void {
    openConfirm({
      cancelLabel: translate('edit.confirm.cancel'),
      confirmLabel: translate(`recommendations.${kind}.confirm`),
      label: translate(`recommendations.${kind}.title`, { name }),
      message: [
        translate('edit.confirm.dailyBudget', {
          from: formatAdMoney(from, currency, locale),
          to: formatAdMoney(to, currency, locale),
        }),
        translate('edit.confirm.live'),
      ].join(' '),
      onConfirm: async () => {
        try {
          await update(level, id, {
            dailyBudget: to,
            expected: { dailyBudget: from },
          });
          NotificationsService.getInstance().success(
            translate('edit.success', { name }),
          );
        } catch (error) {
          logger.error('Failed to change a daily budget', error);
          NotificationsService.getInstance().error(
            getJsonApiErrorMember(error)?.status === 409
              ? translate('recommendations.conflict', { name })
              : getJsonApiErrorMessage(error, translate('edit.error')),
          );
        }
      },
    });
  }

  return { changeDailyBudget, pause, update };
}
