'use client';

import { AgentRemoteCompanionButton } from '@genfeedai/agent/components/AgentRemoteCompanionButton';
import SettingsSection from '@ui/settings/SettingsSection';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import { getDesktopBridge } from '@/lib/desktop/runtime';

/** Pairs a phone or another computer that reviews what the agents here made. */
export default function DesktopCompanionSettings() {
  const translate = useTranslations('agent.remoteCompanion');
  if (!getDesktopBridge()?.studio) {
    return null;
  }

  return (
    <SettingsSection title={translate('title')}>
      <div className="flex items-center justify-between gap-6">
        <Text as="p" color="muted" size="sm">
          {translate('description')}
        </Text>
        <div className="shrink-0">
          <AgentRemoteCompanionButton />
        </div>
      </div>
    </SettingsSection>
  );
}
