import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import MetricCard from '@ui/cards/metric-card/MetricCard';
import { MetricCardGrid } from '@ui/dashboard/MetricCardGrid';
import { Eye, Heart, Sparkles, TrendingUp } from 'lucide-react';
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
        icon={Eye}
        isLoading={isLoading}
        analyticsMetric="posts"
        label={translate('postsAnalyzed')}
        size="md"
        value={String(analysisData.totalVideos)}
      />
      <MetricCard
        icon={Sparkles}
        isLoading={isLoading}
        label={translate('hookPatterns')}
        size="md"
        value={String(analysisData.hookEffectiveness.length)}
      />
      <MetricCard
        icon={TrendingUp}
        isLoading={isLoading}
        label={translate('bestHookAvgEngagement')}
        size="md"
        value={bestHook ? formatCompactNumber(bestHook.avgEngagement) : '-'}
      />
      <MetricCard
        icon={Heart}
        isLoading={isLoading}
        label={translate('topPlatform')}
        size="md"
        value={topPlatform ? topPlatform.platform.toUpperCase() : '-'}
      />
    </MetricCardGrid>
  );
}
