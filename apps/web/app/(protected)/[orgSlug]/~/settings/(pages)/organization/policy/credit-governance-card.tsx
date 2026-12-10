import { Input } from '@ui/primitives/input';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import MixedBadge from '@/features/settings/modal/MixedBadge';
import type { CreditGovernanceCardProps } from '@/features/settings/props/policy.props';

export default function CreditGovernanceCard({
  agentDailyCreditCap,
  brandDailyCreditCap,
  isAgentDailyCreditCapMixed = false,
  isBrandDailyCreditCapMixed = false,
  onAgentDailyCreditCapChange,
  onBrandDailyCreditCapChange,
}: CreditGovernanceCardProps) {
  const translate = useTranslations('pages.organizationSettings.policy');
  const translateMultiOrg = useTranslations('common.settings.multiOrg');

  return (
    <SettingsSection title={translate('creditGovernance')}>
      <SettingsRow
        badge={
          isBrandDailyCreditCapMixed ? (
            <MixedBadge testId="mixed-badge-brand-credit-cap" />
          ) : null
        }
        description={translate('optionalPooledCreditCapApplied')}
        htmlFor="brand-daily-credit-cap"
        label={translate('brandDailyCap')}
      >
        <Input
          id="brand-daily-credit-cap"
          type="number"
          min={0}
          placeholder={
            isBrandDailyCreditCapMixed
              ? translateMultiOrg('mixed')
              : translate('optional')
          }
          value={brandDailyCreditCap}
          onChange={(event) => onBrandDailyCreditCapChange(event.target.value)}
        />
      </SettingsRow>

      <SettingsRow
        badge={
          isAgentDailyCreditCapMixed ? (
            <MixedBadge testId="mixed-badge-agent-credit-cap" />
          ) : null
        }
        description={translate('hardCeilingEnforcedPerStrategy')}
        htmlFor="agent-daily-credit-cap"
        label={translate('agentDailyCap')}
      >
        <Input
          id="agent-daily-credit-cap"
          type="number"
          min={0}
          placeholder={
            isAgentDailyCreditCapMixed
              ? translateMultiOrg('mixed')
              : translate('optional')
          }
          value={agentDailyCreditCap}
          onChange={(event) => onAgentDailyCreditCapChange(event.target.value)}
        />
      </SettingsRow>
    </SettingsSection>
  );
}
