'use client';

import type {
  ChannelVideoSetting,
  ChannelVideoStatus,
} from '@genfeedai/contracts/api-types/contracts';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { CredentialsService } from '@services/organization/credentials.service';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

const CONVERSION_POLL_INTERVAL_MS = 5_000;

/** Prefix of everything read about one account's video limits. */
const channelVideoKey = (credentialId: string) => [
  'channel-video',
  credentialId,
];

const getService = (token: string) => CredentialsService.getInstance(token);

export function useChannelVideoStatus(credentialId: string, assetId: string) {
  return useAuthedQuery<CredentialsService, ChannelVideoStatus>({
    queryFn: (service, signal) =>
      service.getVideoConversion(credentialId, assetId, signal),
    queryKey: [...channelVideoKey(credentialId), 'asset', assetId],
    refetchInterval: ({ state }) =>
      state.data?.conversion?.state === 'processing'
        ? CONVERSION_POLL_INTERVAL_MS
        : false,
    service: getService,
  });
}

export function useChannelVideoSetting(credentialId: string) {
  return useAuthedQuery<CredentialsService, ChannelVideoSetting>({
    queryFn: (service, signal) =>
      service.getVideoConversionSetting(credentialId, signal),
    queryKey: [...channelVideoKey(credentialId), 'setting'],
    service: getService,
  });
}

/**
 * Writes for one account. Each one re-reads everything under the account, so
 * the alert's checkbox and the settings toggle always show the stored value.
 */
export function useChannelVideoActions(credentialId: string) {
  const translate = useTranslations('ui.channelVideo');
  const getCredentialsService = useAuthedService(getService);
  const queryClient = useQueryClient();
  const [isConverting, setIsConverting] = useState(false);
  const [isSavingSetting, setIsSavingSetting] = useState(false);

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: channelVideoKey(credentialId) });

  async function convert(assetId: string) {
    setIsConverting(true);
    try {
      const service = await getCredentialsService();
      await service.convertVideo(credentialId, assetId);
      await refresh();
    } catch (error: unknown) {
      logger.error('Failed to convert video for channel', error);
      NotificationsService.getInstance().error(translate('convertError'));
    } finally {
      setIsConverting(false);
    }
  }

  async function saveSetting(isAutoConvertEnabled: boolean) {
    setIsSavingSetting(true);
    try {
      const service = await getCredentialsService();
      await service.updateVideoConversionSetting(
        credentialId,
        isAutoConvertEnabled,
      );
      await refresh();
    } catch (error: unknown) {
      logger.error('Failed to save video conversion setting', error);
      NotificationsService.getInstance().error(translate('settingError'));
    } finally {
      setIsSavingSetting(false);
    }
  }

  return { convert, isConverting, isSavingSetting, saveSetting };
}
