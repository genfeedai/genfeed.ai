'use client';
import Card from '@ui/card/Card';
import { ChartEmptyState } from '@ui/primitives/chart-empty-state';
import LoadingOverlay from '@ui/primitives/loading-overlay';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import type { PlatformBreakdownChartProps } from '@/features/analytics/props/analytics.props';

const PlatformBreakdownChartCanvas = dynamic(
  () =>
    import('./platform-breakdown-chart-canvas').then(
      (m) => m.PlatformBreakdownChartCanvas,
    ),
  { ssr: false },
);

export function PlatformBreakdownChart({
  data,
  title = 'Platform Distribution',
  isLoading = false,
  height = 300,
  className = '',
  emptyAction,
}: PlatformBreakdownChartProps) {
  const translate = useTranslations('ui.analyticsCharts.platformDistribution');
  const chartData = data ?? [];
  // Zero-value platforms are noise — empty when nothing has signal.
  const filteredData = chartData.filter((item) => item.value > 0);
  const isEmpty = filteredData.length === 0;

  // Add total to each data point for percentage calculation
  const total = filteredData.reduce((sum, item) => sum + item.value, 0);
  const dataWithTotal = filteredData.map((item) => ({ ...item, total }));

  return (
    <WorkspaceSurface density="compact" framed={false} title={title}>
      <Card className={className}>
        <div className="relative" style={{ height }}>
          {isLoading && <LoadingOverlay tone="veil" />}

          {isEmpty && !isLoading ? (
            <ChartEmptyState
              action={emptyAction}
              description={translate('emptyDescription')}
              shape="donut"
              title={translate('emptyTitle')}
            />
          ) : null}

          {!isEmpty ? (
            <PlatformBreakdownChartCanvas data={dataWithTotal} />
          ) : null}
        </div>
      </Card>
    </WorkspaceSurface>
  );
}
