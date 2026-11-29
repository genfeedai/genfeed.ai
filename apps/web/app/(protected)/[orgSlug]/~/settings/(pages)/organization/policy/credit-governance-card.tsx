import { Input } from '@ui/primitives/input';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import type { CreditGovernanceCardProps } from '@/features/settings/props/policy.props';

export default function CreditGovernanceCard({
  agentDailyCreditCap,
  brandDailyCreditCap,
  onAgentDailyCreditCapChange,
  onBrandDailyCreditCapChange,
}: CreditGovernanceCardProps) {
  return (
    <SettingsSection title="Credit Governance">
      <SettingsRow
        description="Optional pooled-credit cap applied per brand across all agents."
        htmlFor="brand-daily-credit-cap"
        label="Brand Daily Cap"
      >
        <Input
          id="brand-daily-credit-cap"
          type="number"
          min={0}
          placeholder="Optional"
          value={brandDailyCreditCap}
          onChange={(event) => onBrandDailyCreditCapChange(event.target.value)}
        />
      </SettingsRow>

      <SettingsRow
        description="Hard ceiling enforced per strategy against the org pool."
        htmlFor="agent-daily-credit-cap"
        label="Agent Daily Cap"
      >
        <Input
          id="agent-daily-credit-cap"
          type="number"
          min={0}
          placeholder="Optional"
          value={agentDailyCreditCap}
          onChange={(event) => onAgentDailyCreditCapChange(event.target.value)}
        />
      </SettingsRow>
    </SettingsSection>
  );
}
