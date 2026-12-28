'use client';

import { InlineMessage } from '@ui/primitives/inline-message';
import SettingsSection from '@ui/settings/SettingsSection';
import SettingsToggleRow from '@ui/settings/SettingsToggleRow';
import { useTranslations } from 'next-intl';
import { useOrganizationSwitches } from '@/features/settings/hooks/use-organization-switches/use-organization-switches';
import MixedBadge from '@/features/settings/modal/MixedBadge';
import type {
  OrganizationSwitch,
  OrganizationSwitchesCardProps,
  OrganizationSwitchGroup,
} from '@/features/settings/props/organization-switches.props';

const SWITCHES: Record<OrganizationSwitchGroup, readonly OrganizationSwitch[]> =
  {
    organizationGeneration: [
      { key: 'isGenerateVideosEnabled', messageKey: 'video' },
      { key: 'isGenerateImagesEnabled', messageKey: 'image' },
      { key: 'isGenerateMusicEnabled', messageKey: 'music' },
      { key: 'isGenerateArticlesEnabled', messageKey: 'article' },
    ],
    organizationNotifications: [
      { key: 'isNotificationsEmailEnabled', messageKey: 'email' },
      { key: 'isNotificationsTelegramEnabled', messageKey: 'telegram' },
    ],
  };

/** One group of on/off choices an owner or admin makes for everyone. */
export default function OrganizationSwitchesCard({
  group,
}: OrganizationSwitchesCardProps) {
  const generation = useTranslations('pages.settings.organizationGeneration');
  const notifications = useTranslations(
    'pages.settings.organizationNotifications',
  );
  const translate =
    group === 'organizationGeneration' ? generation : notifications;
  const { canManage, change, isDisabled, read, status } =
    useOrganizationSwitches();

  return (
    <SettingsSection
      description={translate(canManage ? 'description' : 'adminOnly')}
      title={translate('title')}
    >
      {SWITCHES[group].map(({ key, messageKey }) => {
        const { isMixed, isOn } = read(key);
        return (
          <SettingsToggleRow
            agentConfirm={translate(`${messageKey}.confirm`)}
            badge={
              isMixed ? <MixedBadge testId={`mixed-badge-${key}`} /> : null
            }
            description={translate(`${messageKey}.description`)}
            isChecked={isOn}
            isDisabled={isDisabled}
            key={key}
            label={translate(`${messageKey}.label`)}
            onCheckedChange={(isEnabled) => {
              void change(key, isEnabled);
            }}
          />
        );
      })}
      {status ? (
        <InlineMessage tone={status.tone}>{status.text}</InlineMessage>
      ) : null}
    </SettingsSection>
  );
}
