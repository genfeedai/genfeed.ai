'use client';
import { AnalyticsMetric } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { formatFullNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import Card from '@ui/card/Card';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { ChartEmptyState } from '@ui/primitives/chart-empty-state';
import LoadingOverlay from '@ui/primitives/loading-overlay';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import { RankedBarRows } from '@/features/analytics/components/analytics/charts/ranked-bar-rows';
import type { BrandPerformanceChartProps } from '@/props/analytics/charts.props';

/** The table under the chart lists every brand. */
const MAX_BRANDS = 5;

const METRIC_LABELS = {
  engagement: 'Engagement',
  posts: 'Posts',
  views: 'Views',
};

type BrandMetricKey = keyof typeof METRIC_LABELS;

const METRIC_OPTIONS = (Object.keys(METRIC_LABELS) as BrandMetricKey[]).map(
  (value) => ({ label: METRIC_LABELS[value], value }),
);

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

  // Brands with only zeros still "exist" in the API — treat no signal as empty
  // so we don't show a blank chart frame with metric toggles and no story.
  const hasSignal = Boolean(
    data?.some((row) => row.engagement > 0 || row.posts > 0 || row.views > 0),
  );
  const isEmpty = !data || data.length === 0 || !hasSignal;
  // Posts are counted from published posts, engagement and views from synced
  // platform metrics. Brands can have posts and no metrics yet, which would
  // rank every brand at zero under the Engagement toggle.
  const hasMetricSignal = Boolean(data?.some((row) => row[activeMetric] > 0));
  const hasPostSignal = Boolean(data?.some((row) => row.posts > 0));
  const isMetricEmpty = !isEmpty && !hasMetricSignal;

  const rankedBrands =
    isEmpty || isMetricEmpty
      ? []
      : data
          .toSorted((a, b) => b[activeMetric] - a[activeMetric])
          .slice(0, MAX_BRANDS);
  const topValue = rankedBrands[0]?.[activeMetric] ?? 0;

  return (
    <WorkspaceSurface density="compact" framed={false} title={title}>
      <Card className={cn('flex-1', className)}>
        {!isEmpty ? (
          <SegmentedControl
            ariaLabel={title}
            className="mb-5"
            isDisabled={isLoading}
            onValueChange={setActiveMetric}
            options={METRIC_OPTIONS}
            value={activeMetric}
          />
        ) : null}

        <div
          className="relative"
          style={rankedBrands.length === 0 ? { height } : undefined}
        >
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

          {rankedBrands.length > 0 ? (
            <RankedBarRows
              ariaLabel={title}
              rows={rankedBrands.map((brand) => ({
                icon: (
                  <BrandAvatar
                    alt=""
                    name={brand.name}
                    size="md"
                    src={brand.logo}
                  />
                ),
                id: brand.id,
                label: brand.name,
                percent: (brand[activeMetric] / topValue) * 100,
                value: formatFullNumber(brand[activeMetric]),
              }))}
            />
          ) : null}
        </div>
      </Card>
    </WorkspaceSurface>
  );
}
