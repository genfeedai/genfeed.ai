'use client';

import { InlineMessage } from '@ui/primitives/inline-message';
import { Switch } from '@ui/primitives/switch';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { useOrganizationSwitches } from '@/features/settings/hooks/use-organization-switches/use-organization-switches';
import MixedBadge from '@/features/settings/modal/MixedBadge';
import type { AutomationSettingField } from '@/features/settings/props/organization-automation-card.props';

const AUTOMATION_SETTING_FIELDS: AutomationSettingField[] = [
  { key: 'isBreakoutResponsesEnabled', messageKey: 'breakoutResponses' },
  { key: 'isBreakoutAutoPublishEnabled', messageKey: 'breakoutAutoPublish' },
  { key: 'isBreakoutRepurposeDraftsEnabled', messageKey: 'breakoutDrafts' },
  { key: 'isBrandVisionChecksEnabled', messageKey: 'brandVision' },
];

/**
 * The organization's opt-ins for paid and automatic work (#6526, #6727, #13088): breakout
 * responses, breakout auto-publish, breakout drafts and brand vision checks. All four are
 * off until an owner or admin turns them on. The API enforces the same role on the settings
 * PATCH; this card only mirrors it so a member sees the state without being offered a switch
 * they cannot use.
 */
export default function OrganizationAutomationCard() {
  const translate = useTranslations('pages.settings.organizationAutomation');
  const { canManage, change, hasAnyOn, isDisabled, isPending, read, status } =
    useOrganizationSwitches();
  const isResponsesEnabled = hasAnyOn('isBreakoutResponsesEnabled');

  return (
    <SettingsSection
      description={!canManage ? translate('adminOnly') : undefined}
      title={translate('title')}
    >
      <div aria-busy={isPending} className="flex flex-col gap-5">
        {AUTOMATION_SETTING_FIELDS.map((field) => {
          const label = translate(`${field.messageKey}.label`);
          const isAutoPublishWaiting =
            field.key === 'isBreakoutAutoPublishEnabled' && !isResponsesEnabled;
          const { isMixed, isOn } = read(field.key);
          return (
            <SettingsRow
              badge={
                isMixed ? (
                  <MixedBadge testId={`mixed-badge-${field.key}`} />
                ) : null
              }
              description={
                <>
                  {translate(`${field.messageKey}.description`)}
                  {isAutoPublishWaiting ? (
                    <span className="mt-1 block">
                      {translate('breakoutAutoPublish.requiresResponses')}
                    </span>
                  ) : null}
                  {field.key === 'isBrandVisionChecksEnabled' ? (
                    <span className="mt-1 block">
                      {translate('brandVision.cost')}
                    </span>
                  ) : null}
                </>
              }
              key={field.key}
              label={label}
            >
              <Switch
                aria-label={label}
                data-agent-confirm={translate(`${field.messageKey}.confirm`)}
                isChecked={isOn}
                isDisabled={isDisabled || isAutoPublishWaiting}
                onCheckedChange={(isEnabled) => {
                  void change(field.key, isEnabled);
                }}
              />
            </SettingsRow>
          );
        })}
      </div>
      {status ? (
        <InlineMessage tone={status.tone}>{status.text}</InlineMessage>
      ) : null}
    </SettingsSection>
  );
}
