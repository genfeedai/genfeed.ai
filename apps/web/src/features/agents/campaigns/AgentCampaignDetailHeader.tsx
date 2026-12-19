'use client';

import type {
  AgentCampaignStatus,
  IAgentCampaignStatusResponse,
} from '@genfeedai/contracts/interfaces';
import type { AgentCampaign } from '@services/automation/agent-campaigns.service';
import KPISection from '@ui/kpi/kpi-section/KPISection';
import { Badge } from '@ui/primitives/badge';
import { useTranslations } from 'next-intl';

const STATUS_BADGE_VARIANTS: Record<
  AgentCampaignStatus,
  'secondary' | 'success' | 'warning' | 'default'
> = {
  active: 'success',
  completed: 'default',
  draft: 'secondary',
  paused: 'warning',
};

type Props = {
  campaign: AgentCampaign;
  status: IAgentCampaignStatusResponse | null;
};

export default function AgentCampaignDetailHeader({ campaign, status }: Props) {
  const translate = useTranslations('pages.agentCampaigns.detailHeader');

  return (
    <>
      <div className="flex items-center gap-4">
        <Badge variant={STATUS_BADGE_VARIANTS[campaign.status]}>
          {campaign.status}
        </Badge>
      </div>

      <KPISection
        title={translate('programOverview')}
        gridCols={{ desktop: 4, mobile: 2 }}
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
            label: translate('creditsUsed'),
            value: campaign.creditsUsed.toLocaleString(),
          },
          {
            label: translate('creditsAllocated'),
            value: campaign.creditsAllocated.toLocaleString(),
          },
        ]}
      />
    </>
  );
}
