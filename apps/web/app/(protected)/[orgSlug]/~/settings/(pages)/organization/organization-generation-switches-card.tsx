'use client';

import { InlineMessage } from '@ui/primitives/inline-message';
import SettingsSection from '@ui/settings/SettingsSection';
import SettingsToggleRow from '@ui/settings/SettingsToggleRow';
import { useTranslations } from 'next-intl';
import { useOrganizationSwitches } from '@/features/settings/hooks/use-organization-switches/use-organization-switches';
import MixedBadge from '@/features/settings/modal/MixedBadge';

const GENERATION_SWITCHES = [
  { key: 'isGenerateVideosEnabled', messageKey: 'video' },
  { key: 'isGenerateImagesEnabled', messageKey: 'image' },
  { key: 'isGenerateMusicEnabled', messageKey: 'music' },
  { key: 'isGenerateArticlesEnabled', messageKey: 'article' },
] as const;

/** What the organization lets its members, agents and workflows generate. */
export default function OrganizationGenerationSwitchesCard() {
  const translate = useTranslations('pages.settings.organizationGeneration');
  const { canManage, change, isDisabled, read, status } =
    useOrganizationSwitches();

  return (
    <SettingsSection
      description={translate(canManage ? 'description' : 'adminOnly')}
      title={translate('title')}
    >
      {GENERATION_SWITCHES.map(({ key, messageKey }) => {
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
