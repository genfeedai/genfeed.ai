'use client';

import { Switch } from '@ui/primitives/switch';
import SettingsRow from '@ui/settings/SettingsRow';
import { useTranslations } from 'next-intl';
import type { SettingsMcpApprovalCardProps } from '@/features/settings/props/settings-mcp-approval-card.props';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';

/**
 * Settings → Personal: the member half of "Require approval for MCP requests". It can only
 * relax the organization's choice, so while the organization requires approval the switch
 * stays on and says why.
 */
export default function SettingsMcpApprovalCard({
  isRequired,
  isSaving,
  onChange,
}: SettingsMcpApprovalCardProps) {
  const translate = useTranslations('common.settings.profile.mcpApproval');
  const { settings } = useOrganization();
  const isOrganizationRequired = settings?.isMcpApprovalRequired === true;

  return (
    <SettingsRow
      description={
        <>
          {translate('switchDescription')}
          {isOrganizationRequired ? (
            <span className="mt-1 block">
              {translate('organizationRequired')}
            </span>
          ) : null}
        </>
      }
      label={translate('cardTitle')}
    >
      <Switch
        aria-label={translate('label')}
        data-agent-confirm={translate('confirm')}
        isChecked={isOrganizationRequired || isRequired}
        isDisabled={isSaving || isOrganizationRequired}
        onCheckedChange={onChange}
      />
    </SettingsRow>
  );
}
