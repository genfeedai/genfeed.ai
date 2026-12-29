'use client';

import { InlineMessage } from '@ui/primitives/inline-message';
import { Switch } from '@ui/primitives/switch';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { useOrganizationSwitches } from '@/features/settings/hooks/use-organization-switches/use-organization-switches';
import MixedBadge from '@/features/settings/modal/MixedBadge';

/**
 * The organization half of "Require approval for MCP requests". The organization owns the
 * credit pool, so approvals stay off until an owner or admin turns them on, and a member's
 * own setting can only relax the organization's choice. The API enforces the same role on
 * the settings PATCH; this card only mirrors it.
 */
export default function OrganizationMcpApprovalCard() {
  const translate = useTranslations('pages.settings.organizationMcpApproval');
  const { canManage, change, isDisabled, read, status } =
    useOrganizationSwitches();
  const { isMixed, isOn: isRequired } = read('isMcpApprovalRequired');

  return (
    <SettingsSection
      description={!canManage ? translate('adminOnly') : undefined}
      title={translate('title')}
    >
      <SettingsRow
        badge={
          isMixed ? (
            <MixedBadge testId="mixed-badge-isMcpApprovalRequired" />
          ) : null
        }
        description={
          <>
            {translate('switchDescription')}
            {!isRequired ? (
              <span className="mt-1 block">{translate('risk')}</span>
            ) : null}
          </>
        }
        label={translate('label')}
      >
        <Switch
          aria-label={translate('label')}
          data-agent-confirm={translate('confirm')}
          isChecked={isRequired}
          isDisabled={isDisabled}
          onCheckedChange={(isEnabled) => {
            void change('isMcpApprovalRequired', isEnabled);
          }}
        />
      </SettingsRow>
      {status ? (
        <InlineMessage tone={status.tone}>{status.text}</InlineMessage>
      ) : null}
    </SettingsSection>
  );
}
