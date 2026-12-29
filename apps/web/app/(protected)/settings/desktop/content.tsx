'use client';

import { getClientSurface } from '@genfeedai/config/deployment';
import { EmptyState } from '@ui/primitives/empty-state';
import { Monitor } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSyncExternalStore } from 'react';
import DesktopCompanionSettings from '@/components/desktop/DesktopCompanionSettings';
import DesktopEditingToolsSettings from '@/components/desktop/DesktopEditingToolsSettings';
import DesktopRemoteControlSettings from '@/components/desktop/DesktopRemoteControlSettings';
import DesktopStartupSettings from '@/components/desktop/DesktopStartupSettings';
import DesktopWorkspaceSettings from '@/components/desktop/DesktopWorkspaceSettings';

const subscribeToClientSurface = () => () => {};

/** Workspace folder and editing tools. Only the Desktop app has either. */
export default function DesktopContent() {
  const translate = useTranslations('pages.desktopSettings');
  const surface = useSyncExternalStore(
    subscribeToClientSurface,
    getClientSurface,
    () => 'web',
  );

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      {surface === 'desktop' ? (
        <>
          <DesktopStartupSettings />
          <DesktopRemoteControlSettings />
          <DesktopCompanionSettings />
          <DesktopWorkspaceSettings />
          <DesktopEditingToolsSettings />
        </>
      ) : (
        <EmptyState
          icon={Monitor}
          surface="card"
          title={translate('unavailable')}
        />
      )}
    </div>
  );
}
