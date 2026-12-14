'use client';

import type { IGenfeedDesktopBridge } from '@genfeedai/contracts/desktop';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import SettingSwitch from '@/components/ui/setting-switch';
import { getDesktopBridge } from '@/lib/desktop/runtime';

const LOGIN_ITEM_QUERY_KEY = ['desktop', 'login-item-settings'] as const;

function DesktopStartupSettingsContent({
  bridge,
}: {
  readonly bridge: IGenfeedDesktopBridge;
}) {
  const translate = useTranslations('pages.desktopSettings.startup');
  const notifications = NotificationsService.getInstance();
  const queryClient = useQueryClient();
  const [isSaving, setIsSaving] = useState(false);

  const loginItemQuery = useQuery({
    queryFn: async () => {
      try {
        const settings = await bridge.app.getLoginItemSettings?.();
        return settings?.openAtLogin ?? false;
      } catch (error: unknown) {
        logger.error('Failed to read desktop login-item settings', error);
        return false;
      }
    },
    queryKey: LOGIN_ITEM_QUERY_KEY,
  });

  const openAtLogin = loginItemQuery.data;

  const handleToggle = async (next: boolean) => {
    const previous = openAtLogin;
    queryClient.setQueryData<boolean>(LOGIN_ITEM_QUERY_KEY, next);
    setIsSaving(true);
    try {
      const saved = await bridge.app.setLoginItemSettings?.({
        openAtLogin: next,
      });
      queryClient.setQueryData<boolean>(
        LOGIN_ITEM_QUERY_KEY,
        saved?.openAtLogin ?? next,
      );
    } catch (error: unknown) {
      logger.error('Failed to update desktop login-item settings', error);
      queryClient.setQueryData<boolean>(
        LOGIN_ITEM_QUERY_KEY,
        previous ?? false,
      );
      notifications.error(translate('saveError'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <SettingsSection title={translate('title')}>
      <SettingSwitch
        description={translate('openAtLoginDescription')}
        isChecked={openAtLogin ?? false}
        isDisabled={isSaving || openAtLogin === undefined}
        isLoading={loginItemQuery.isPending}
        label={translate('openAtLoginLabel')}
        onCheckedChange={(checked) => {
          void handleToggle(checked);
        }}
      />
    </SettingsSection>
  );
}

/** Opt-in open-at-login setting for Genfeed Desktop (off by default). */
export default function DesktopStartupSettings() {
  const bridge = getDesktopBridge();
  if (!bridge?.app.getLoginItemSettings || !bridge.app.setLoginItemSettings) {
    return null;
  }
  return <DesktopStartupSettingsContent bridge={bridge} />;
}
