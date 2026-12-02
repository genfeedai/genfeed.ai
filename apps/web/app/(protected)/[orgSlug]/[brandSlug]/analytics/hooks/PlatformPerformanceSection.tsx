import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import Card from '@ui/card/Card';
import CollectionGrid from '@ui/collection/CollectionGrid';
import MetricItem from '@ui/display/metric-item/MetricItem';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import { useTranslations } from 'next-intl';
import type { Props } from '@/features/analytics/props/platform-performance-section.props';

export default function PlatformPerformanceSection({ topPlatforms }: Props) {
  const translate = useTranslations('pages.analytics.hooks');

  if (topPlatforms.length === 0) {
    return null;
  }

  return (
    <CollectionGrid as="section" maxColumns={3}>
      {topPlatforms.map((platformData) => (
        <Card
          key={platformData.platform}
          data-testid={`hook-platform-${platformData.platform}`}
        >
          <div className="space-y-4 p-4">
            <PlatformBadge platform={platformData.platform} />
            <div className="grid grid-cols-2 gap-3 text-sm">
              <MetricItem
                analyticsMetric="views"
                label={translate('totalViews')}
                value={formatCompactNumber(platformData.totalViews)}
              />
              <MetricItem
                analyticsMetric="engagement"
                label={translate('totalEngagement')}
                value={formatCompactNumber(platformData.totalEngagement)}
              />
            </div>
          </div>
        </Card>
      ))}
    </CollectionGrid>
  );
}
