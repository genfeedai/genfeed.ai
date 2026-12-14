'use client';

import type { IGenfeedDesktopBridge } from '@genfeedai/contracts/desktop';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import SettingSwitch from '@/components/ui/setting-switch';
import { getDesktopBridge } from '@/lib/desktop/runtime';

function DesktopStartupSettingsContent({
  bridge,
}: {
  readonly bridge: IGenfeedDesktopBridge;
}) {
  const translate = useTranslations('pages.desktopSettings.startup');
  const notifications = NotificationsService.getInstance();
  const [openAtLogin, setOpenAtLogin] = useState<boolean | undefined>(
    undefined,
  );
  const [isSaving, setIsSaving] = useState(false);

  // use-effect-audit: ignore reads initial Electron login-item preference on mount
  useEffect(() => {
    let active = true;
    const read = async () => {
      try {
        const settings = await bridge.app.getLoginItemSettings?.();
        if (active) {
          setOpenAtLogin(settings?.openAtLogin ?? false);
        }
      } catch (error: unknown) {
        logger.error('Failed to read desktop login-item settings', error);
        if (active) {
          setOpenAtLogin(false);
        }
      }
    };
    void read();
    return () => {
      active = false;
    };
  }, [bridge]);

  const handleToggle = async (next: boolean) => {
    const previous = openAtLogin;
    setOpenAtLogin(next);
    setIsSaving(true);
    try {
      const saved = await bridge.app.setLoginItemSettings?.({
        openAtLogin: next,
      });
      setOpenAtLogin(saved?.openAtLogin ?? next);
    } catch (error: unknown) {
      logger.error('Failed to update desktop login-item settings', error);
      setOpenAtLogin(previous ?? false);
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
        isLoading={openAtLogin === undefined}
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
