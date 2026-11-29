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
  return (
    <SettingsSection title="Autonomous Agent Policy">
      <SettingsRow
        description={
          qualityTierOptions.find(
            (option) => option.value === qualityTierDefault,
          )?.description
        }
        htmlFor="org-quality-tier-default"
        label="Default Quality Tier"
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

      <SettingsRow htmlFor="org-autonomy-default" label="Default Autonomy Mode">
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
                Generate then Review
              </SelectItem>
              <SelectItem value={AgentAutonomyMode.AUTO_PUBLISH}>
                Auto-Publish
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}
