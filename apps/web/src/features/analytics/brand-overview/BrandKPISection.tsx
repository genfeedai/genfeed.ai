'use client';

import type { IAnalytics } from '@genfeedai/contracts/interfaces';
import { formatCompactNumberIntl } from '@helpers/formatting/format/format.helper';
import KPISection from '@ui/kpi/kpi-section/KPISection';
import { useTranslations } from 'next-intl';

type BrandKPISectionProps = {
  analytics: IAnalytics | null;
  isLoading: boolean;
  platformCount: number;
};

export default function BrandKPISection({
  analytics,
  isLoading,
  platformCount,
}: BrandKPISectionProps) {
  const translate = useTranslations('pages.analytics.brandOverview');

  return (
    <KPISection
      title={translate('brandPerformance')}
      gridCols={{ desktop: 3, mobile: 1 }}
      className="bg-background"
      isLoading={isLoading}
      items={[
        {
          analyticsMetric: 'posts' as const,
          label: translate('totalPosts'),
          value: analytics?.totalPosts || 0,
        },
        {
          analyticsMetric: 'views' as const,
          label: translate('totalViews'),
          trend: analytics?.viewsGrowth || undefined,
          value: analytics?.totalViews || 0,
        },
        {
          analyticsMetric: analytics?.totalEngagement
            ? ('engagement' as const)
            : analytics?.totalLikes
              ? ('likes' as const)
              : ('engagement' as const),
          label: translate('totalEngagement'),
          trend: analytics?.engagementGrowth || undefined,
          value: analytics?.totalEngagement || analytics?.totalLikes || 0,
        },
        {
          analyticsMetric: 'engagementRate' as const,
          label: translate('engagementRate'),
          value: analytics?.avgEngagementRate
            ? `${analytics.avgEngagementRate.toFixed(2)}%`
            : '0%',
        },
        {
          label: translate('activePlatforms'),
          value: platformCount,
        },
        {
          analyticsMetric: 'views' as const,
          label: translate('avgViewsPost'),
          analyticsMetricVariant: 'perPost' as const,
          value:
            analytics?.totalPosts && analytics?.totalViews
              ? formatCompactNumberIntl(
                  analytics.totalViews / analytics.totalPosts,
                )
              : 0,
        },
      ]}
    />
  );
}
