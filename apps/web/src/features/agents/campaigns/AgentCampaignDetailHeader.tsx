'use client';

import type { IAgentCampaignStatusResponse } from '@genfeedai/contracts/interfaces';
import type { AgentCampaign } from '@services/automation/agent-campaigns.service';
import KPISection from '@ui/kpi/kpi-section/KPISection';
import { useTranslations } from 'next-intl';
import { getLimitPercentUsed } from '@/features/agents/limit-share.helper';

type Props = {
  campaign: AgentCampaign;
  status: IAgentCampaignStatusResponse | null;
};

export default function AgentCampaignDetailHeader({ campaign, status }: Props) {
  const translate = useTranslations('pages.agentCampaigns.detailHeader');

  return (
    <KPISection
      title={translate('programOverview')}
      gridCols={{ desktop: 3, mobile: 1 }}
      items={[
        {
          label: translate('agentsRunning'),
          value: status?.agentsRunning ?? 0,
        },
        {
          label: translate('contentProduced'),
          value: status?.contentProduced ?? 0,
        },
        {
          label: translate('budgetUsed'),
          value: `${getLimitPercentUsed(campaign.creditsUsed, campaign.creditsAllocated)}%`,
        },
      ]}
    />
  );
}
