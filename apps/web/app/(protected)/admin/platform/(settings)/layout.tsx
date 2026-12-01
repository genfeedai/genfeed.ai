'use client';

import type { LayoutProps } from '@props/layout/layout.props';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import { Settings } from 'lucide-react';
import { useTranslations } from 'next-intl';
import PlatformSettingsProvider, {
  usePlatformSettings,
} from './platform-settings.provider';

function PlatformSettingsShell({ children }: LayoutProps) {
  const { isRefreshing, refresh } = usePlatformSettings();
  const translate = useTranslations('pages.platformSettings');

  return (
    <AdminPageShell
      title={translate('title')}
      icon={Settings}
      onRefresh={() => {
        void refresh();
      }}
      isRefreshing={isRefreshing}
    >
      {children}
    </AdminPageShell>
  );
}

export default function PlatformSettingsLayout({ children }: LayoutProps) {
  return (
    <PlatformSettingsProvider>
      <PlatformSettingsShell>{children}</PlatformSettingsShell>
    </PlatformSettingsProvider>
  );
}
