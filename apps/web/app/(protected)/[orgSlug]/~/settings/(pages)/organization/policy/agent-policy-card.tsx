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
import MixedBadge from '@/features/settings/modal/MixedBadge';
import type {
  AgentPolicyCardProps,
  AgentPolicyState,
} from '@/features/settings/props/policy.props';

export default function AgentPolicyCard({
  autonomyDefault,
  isAutonomyMixed = false,
  isQualityTierMixed = false,
  isSaving,
  onAutonomyDefaultChange,
  onQualityTierDefaultChange,
  qualityTierDefault,
  qualityTierOptions,
}: AgentPolicyCardProps) {
  const translate = useTranslations('pages.organizationSettings.policy');
  const translateMultiOrg = useTranslations('common.settings.multiOrg');

  return (
    <SettingsSection title={translate('autonomousAgentPolicy')}>
      <SettingsRow
        badge={
          isQualityTierMixed ? (
            <MixedBadge testId="mixed-badge-quality-tier" />
          ) : null
        }
        description={
          isQualityTierMixed
            ? undefined
            : qualityTierOptions.find(
                (option) => option.value === qualityTierDefault,
              )?.description
        }
        htmlFor="org-quality-tier-default"
        label={translate('defaultQualityTier')}
      >
        <Select
          value={isQualityTierMixed ? '' : qualityTierDefault}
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
            <SelectValue
              placeholder={
                isQualityTierMixed ? translateMultiOrg('mixed') : undefined
              }
            />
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
        badge={
          isAutonomyMixed ? <MixedBadge testId="mixed-badge-autonomy" /> : null
        }
        htmlFor="org-autonomy-default"
        label={translate('defaultAutonomyMode')}
      >
        <div
          className="w-full"
          data-agent-confirm="Changes how much the agents may do without asking you first"
        >
          <Select
            value={isAutonomyMixed ? '' : autonomyDefault}
            disabled={isSaving}
            onValueChange={(value) =>
              onAutonomyDefaultChange(value as AgentAutonomyMode)
            }
          >
            <SelectTrigger className="w-full rounded" id="org-autonomy-default">
              <SelectValue
                placeholder={
                  isAutonomyMixed ? translateMultiOrg('mixed') : undefined
                }
              />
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
