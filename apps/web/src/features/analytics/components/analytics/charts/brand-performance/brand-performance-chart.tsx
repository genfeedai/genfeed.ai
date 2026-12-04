'use client';
import { AnalyticsMetric } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { ChartEmptyState } from '@ui/primitives/chart-empty-state';
import LoadingOverlay from '@ui/primitives/loading-overlay';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import { chartNeutralSeries } from '@/features/analytics/components/analytics/charts/chart-theme';
import type { BrandPerformanceChartProps } from '@/props/analytics/charts.props';

const BrandPerformanceChartCanvas = dynamic(
  () =>
    import('./brand-performance-chart-canvas').then(
      (m) => m.BrandPerformanceChartCanvas,
    ),
  { ssr: false },
);

const METRIC_COLORS = {
  engagement: 'var(--accent-rose)',
  posts: chartNeutralSeries[0],
  views: 'hsl(var(--foreground))',
};

const METRIC_LABELS = {
  engagement: 'Engagement',
  posts: 'Posts',
  views: 'Views',
};

type BrandMetricKey = keyof typeof METRIC_COLORS;

export function BrandPerformanceChart({
  data,
  title = 'Top Brands Performance',
  metric = AnalyticsMetric.ENGAGEMENT,
  isLoading = false,
  height = 300,
  className = '',
  emptyAction,
}: BrandPerformanceChartProps) {
  const translate = useTranslations('ui.analyticsCharts.brandPerformance');
  const [activeMetric, setActiveMetric] = useState<BrandMetricKey>(
    String(metric).toLowerCase() as BrandMetricKey,
  );
  const chartConfig = useMemo(
    () =>
      Object.fromEntries(
        (Object.keys(METRIC_LABELS) as BrandMetricKey[]).map((metricKey) => [
          metricKey,
          {
            color: METRIC_COLORS[metricKey],
            label: METRIC_LABELS[metricKey],
          },
        ]),
      ),
    [],
  );

  // Brands with only zeros still "exist" in the API — treat no signal as empty
  // so we don't show a blank chart frame with metric toggles and no story.
  const hasSignal = Boolean(
    data?.some((row) => row.engagement > 0 || row.posts > 0 || row.views > 0),
  );
  const isEmpty = !data || data.length === 0 || !hasSignal;
  // Posts are counted from published posts, engagement and views from synced
  // platform metrics. Brands can have posts and no metrics yet, which drew
  // invisible zero-height bars under the Engagement toggle.
  const hasMetricSignal = Boolean(data?.some((row) => row[activeMetric] > 0));
  const hasPostSignal = Boolean(data?.some((row) => row.posts > 0));
  const isMetricEmpty = !isEmpty && !hasMetricSignal;

  // Sort and take top 10 brands by selected metric
  const sortedData =
    isEmpty || isMetricEmpty
      ? []
      : data.toSorted((a, b) => b[activeMetric] - a[activeMetric]).slice(0, 10);

  return (
    <WorkspaceSurface density="compact" framed={false} title={title}>
      <Card className={className}>
        {!isEmpty ? (
          <OptionTileGroup
            ariaLabel={title ?? 'Metric'}
            className="mb-4"
            isDisabled={isLoading}
            onValueChange={setActiveMetric}
            value={activeMetric}
          >
            {(Object.keys(METRIC_LABELS) as BrandMetricKey[]).map(
              (metricKey) => (
                <OptionTile
                  className="w-auto"
                  icon={
                    <span
                      className="inline-block size-3 rounded-full"
                      style={{ backgroundColor: METRIC_COLORS[metricKey] }}
                    />
                  }
                  key={metricKey}
                  size="sm"
                  title={METRIC_LABELS[metricKey]}
                  value={metricKey}
                />
              ),
            )}
          </OptionTileGroup>
        ) : null}

        <div className="relative" style={{ height }}>
          {isLoading && <LoadingOverlay tone="veil" />}

          {isEmpty && !isLoading ? (
            <ChartEmptyState
              action={emptyAction}
              description={translate('emptyDescription')}
              shape="bars"
              title={translate('emptyTitle')}
            />
          ) : null}

          {isMetricEmpty && !isLoading ? (
            <ChartEmptyState
              action={
                hasPostSignal && activeMetric !== 'posts'
                  ? {
                      label: translate('showPosts'),
                      onClick: () => setActiveMetric('posts'),
                    }
                  : undefined
              }
              description={translate(`metricEmpty.${activeMetric}.description`)}
              shape="bars"
              title={translate(`metricEmpty.${activeMetric}.title`)}
            />
          ) : null}

          {!isEmpty && !isMetricEmpty ? (
            <BrandPerformanceChartCanvas
              activeMetric={activeMetric}
              chartConfig={chartConfig}
              data={sortedData}
              fill={METRIC_COLORS[activeMetric]}
            />
          ) : null}
        </div>
      </Card>
    </WorkspaceSurface>
  );
}
