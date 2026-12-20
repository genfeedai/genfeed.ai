'use client';

import type { OutreachCampaign } from '@services/automation/outreach-campaigns.service';
import KPISection from '@ui/kpi/kpi-section/KPISection';
import { useTranslations } from 'next-intl';

type Props = {
  campaigns: OutreachCampaign[];
  isLoading?: boolean;
  activeCampaignsCount: number;
  totalReplies: number;
  successRate: number;
};

/** Zero is also what a workspace with nothing sent yet shows: no verdict. */
function getSuccessRateTone(successRate: number) {
  if (successRate <= 0) {
    return undefined;
  }
  return successRate >= 80 ? ('success' as const) : ('warning' as const);
}

export default function OutreachCampaignsKPI({
  campaigns,
  isLoading = false,
  activeCampaignsCount,
  totalReplies,
  successRate,
}: Props) {
  const translateText = useTranslations('pages.outreachCampaign.kpi');

  const translate = useTranslations('pages.outreachCampaign');

  return (
    <KPISection
      title={translate('statisticsTitle')}
      gridCols={{ desktop: 4, mobile: 2 }}
      isLoading={isLoading}
      items={[
        {
          label: translate('totalSequences'),
          value: campaigns.length,
        },
        {
          label: translateText('active'),
          value: activeCampaignsCount,
          tone: activeCampaignsCount > 0 ? ('success' as const) : undefined,
        },
        {
          label: translateText('totalReplies'),
          value: totalReplies.toLocaleString(),
        },
        {
          label: translateText('successRate'),
          value: `${successRate}%`,
          tone: getSuccessRateTone(successRate),
        },
      ]}
    />
  );
}
