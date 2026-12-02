import { AgentAutonomyMode } from '@genfeedai/contracts';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import type {
  AgentPolicyCardProps,
  AgentPolicyState,
} from '@/features/settings/props/policy.props';

export default function AgentPolicyCard({
  autonomyDefault,
  isSaving,
  onAutonomyDefaultChange,
  onQualityTierDefaultChange,
  qualityTierDefault,
  qualityTierOptions,
}: AgentPolicyCardProps) {
  const translate = useTranslations('pages.organizationSettings.policy');

  return (
    <SettingsSection title={translate('autonomousAgentPolicy')}>
      <SettingsRow
        description={
          qualityTierOptions.find(
            (option) => option.value === qualityTierDefault,
          )?.description
        }
        htmlFor="org-quality-tier-default"
        label={translate('defaultQualityTier')}
      >
        <Select
          value={qualityTierDefault}
          disabled={isSaving}
          onValueChange={(value) =>
            onQualityTierDefaultChange(
              value as NonNullable<AgentPolicyState['qualityTierDefault']>,
            )
          }
        >
          <SelectTrigger
            className="w-full rounded"
            id="org-quality-tier-default"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {qualityTierOptions.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>

      <SettingsRow
        htmlFor="org-autonomy-default"
        label={translate('defaultAutonomyMode')}
      >
        <div
          className="w-full"
          data-agent-confirm="Changes how much the agents may do without asking you first"
        >
          <Select
            value={autonomyDefault}
            disabled={isSaving}
            onValueChange={(value) =>
              onAutonomyDefaultChange(value as AgentAutonomyMode)
            }
          >
            <SelectTrigger className="w-full rounded" id="org-autonomy-default">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={AgentAutonomyMode.SUPERVISED}>
                {translate('generateThenReview')}
              </SelectItem>
              <SelectItem value={AgentAutonomyMode.AUTO_PUBLISH}>
                {translate('autoPublish')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}
