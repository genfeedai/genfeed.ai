import { Input } from '@ui/primitives/input';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import type { CreditGovernanceCardProps } from '@/features/settings/props/policy.props';

export default function CreditGovernanceCard({
  agentDailyCreditCap,
  brandDailyCreditCap,
  onAgentDailyCreditCapChange,
  onBrandDailyCreditCapChange,
}: CreditGovernanceCardProps) {
  const translate = useTranslations('pages.organizationSettings.policy');

  return (
    <SettingsSection title={translate('creditGovernance')}>
      <SettingsRow
        description={translate('optionalPooledCreditCapApplied')}
        htmlFor="brand-daily-credit-cap"
        label={translate('brandDailyCap')}
      >
        <Input
          id="brand-daily-credit-cap"
          type="number"
          min={0}
          placeholder={translate('optional')}
          value={brandDailyCreditCap}
          onChange={(event) => onBrandDailyCreditCapChange(event.target.value)}
        />
      </SettingsRow>

      <SettingsRow
        description={translate('hardCeilingEnforcedPerStrategy')}
        htmlFor="agent-daily-credit-cap"
        label={translate('agentDailyCap')}
      >
        <Input
          id="agent-daily-credit-cap"
          type="number"
          min={0}
          placeholder={translate('optional')}
          value={agentDailyCreditCap}
          onChange={(event) => onAgentDailyCreditCapChange(event.target.value)}
        />
      </SettingsRow>
    </SettingsSection>
  );
}
