'use client';

import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { UpdateAdSetInput } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { AdsGatewayService } from '@services/ads/ads-gateway.service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@ui/primitives/button';
import { Pause, Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import AdsEntityEditDialog from '@/features/ads/AdsEntityEditDialog';
import {
  canEditEntity,
  canPauseEntity,
} from '@/features/ads/ads-manager.helpers';
import type { AdsEntityActionsProps } from '@/features/ads/props/ads-manager.props';

const UPDATE_METHODS = {
  ad: 'updateAd',
  adset: 'updateAdSet',
  campaign: 'updateCampaign',
} as const;

/** Edit and pause for one campaign, ad set or ad. Both ask before they act. */
export default function AdsEntityActions({
  account,
  level,
  row,
  scope,
}: AdsEntityActionsProps) {
  const translate = useTranslations('pages.adsManager');
  const { openConfirm } = useConfirmModal();
  const queryClient = useQueryClient();
  const notifications = useMemo(() => NotificationsService.getInstance(), []);
  const getService = useAuthedService((token: string) =>
    AdsGatewayService.getInstance(token),
  );
  const [isEditing, setIsEditing] = useState(false);

  async function update(changes: UpdateAdSetInput): Promise<void> {
    try {
      const service = await getService();
      await service[UPDATE_METHODS[level]](scope, row.id, changes);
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

  function pause(): void {
    openConfirm({
      cancelLabel: translate('pause.cancel'),
      confirmLabel: translate('pause.confirm'),
      label: translate('pause.title', { name: row.name }),
      message: translate(`pause.${level}`),
      onConfirm: async () => {
        try {
          await update({ status: 'PAUSED' });
          notifications.success(translate('pause.success', { name: row.name }));
        } catch (error) {
          logger.error('Failed to pause an ad platform item', error);
          notifications.error(
            getJsonApiErrorMessage(
              error,
              translate('pause.error', { name: row.name }),
            ),
          );
        }
      },
    });
  }

  if (!canEditEntity(row)) return null;

  return (
    <>
      <Button
        icon={<Pencil aria-hidden="true" className="size-3.5" />}
        label={translate('actions.edit')}
        onClick={() => setIsEditing(true)}
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
      />
      {canPauseEntity(row) ? (
        <Button
          icon={<Pause aria-hidden="true" className="size-3.5" />}
          label={translate('actions.pause')}
          onClick={pause}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        />
      ) : null}
      {isEditing ? (
        <AdsEntityEditDialog
          account={account}
          level={level}
          onClose={() => setIsEditing(false)}
          onSave={update}
          row={row}
        />
      ) : null}
    </>
  );
}
