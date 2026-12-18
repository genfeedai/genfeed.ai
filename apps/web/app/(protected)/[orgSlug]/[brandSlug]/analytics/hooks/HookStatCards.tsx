import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import MetricCard from '@ui/card/metric-card/MetricCard';
import { MetricCardGrid } from '@ui/dashboard/MetricCardGrid';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import { useTranslations } from 'next-intl';
import type { Props } from '@/features/analytics/props/hook-stat-cards.props';

export default function HookStatCards({
  analysisData,
  isLoading = false,
}: Props) {
  const translate = useTranslations('pages.analytics.hooks');

  const bestHook = analysisData.topHooks[0];
  const topPlatform = analysisData.topPlatforms[0];

  return (
    <MetricCardGrid columns={4}>
      <MetricCard
        appearance="inline"
        isLoading={isLoading}
        analyticsMetric="posts"
        label={translate('postsAnalyzed')}
        size="sm"
        value={String(analysisData.totalVideos)}
      />
      <MetricCard
        appearance="inline"
        isLoading={isLoading}
        label={translate('hookPatterns')}
        size="sm"
        value={String(analysisData.hookEffectiveness.length)}
      />
      <MetricCard
        appearance="inline"
        isLoading={isLoading}
        label={translate('bestHookAvgEngagement')}
        size="sm"
        value={bestHook ? formatCompactNumber(bestHook.avgEngagement) : '-'}
      />
      <MetricCard
        appearance="inline"
        isLoading={isLoading}
        label={translate('topPlatform')}
        size="sm"
        value={
          topPlatform ? <PlatformBadge platform={topPlatform.platform} /> : '-'
        }
      />
    </MetricCardGrid>
  );
}
