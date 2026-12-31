'use client';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { formatPercentageSimple } from '@genfeedai/helpers/formatting/format/format.helper';
import { getPlatformIcon } from '@helpers/ui/platform-icon/platform-icon.helper';
import Card from '@ui/card/Card';
import { ChartEmptyState } from '@ui/primitives/chart-empty-state';
import LoadingOverlay from '@ui/primitives/loading-overlay';
import { useTranslations } from 'next-intl';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import {
  chartPlatformColor,
  chartPlatformLabel,
} from '@/features/analytics/components/analytics/charts/chart-theme';
import { RankedBarRows } from '@/features/analytics/components/analytics/charts/ranked-bar-rows';
import type { PlatformBreakdownChartProps } from '@/features/analytics/props/analytics.props';

/** A platform with views never reads as 0.0%. */
function formatShare(percent: number): string {
  return percent < 0.1 ? '<0.1%' : formatPercentageSimple(percent);
}

export function PlatformBreakdownChart({
  data,
  title = 'Platform Distribution',
  isLoading = false,
  height = 300,
  className = '',
  emptyAction,
}: PlatformBreakdownChartProps) {
  const translate = useTranslations('ui.analyticsCharts.platformDistribution');
  // Zero-value platforms are noise — empty when nothing has signal.
  const rankedData = (data ?? [])
    .filter((item) => item.value > 0)
    .toSorted((a, b) => b.value - a.value);
  const isEmpty = rankedData.length === 0;
  const total = rankedData.reduce((sum, item) => sum + item.value, 0);

  return (
    <WorkspaceSurface density="compact" framed={false} title={title}>
      <Card className={cn('flex-1', className)}>
        <div className="relative" style={isEmpty ? { height } : undefined}>
          {isLoading && <LoadingOverlay tone="veil" />}

          {isEmpty && !isLoading ? (
            <ChartEmptyState
              action={emptyAction}
              description={translate('emptyDescription')}
              shape="bars"
              title={translate('emptyTitle')}
            />
          ) : null}

          {!isEmpty ? (
            <RankedBarRows
              ariaLabel={title}
              rows={rankedData.map(({ platform, value }) => {
                const percent = (value / total) * 100;
                return {
                  color: chartPlatformColor(platform),
                  detail: translate('viewsCount', { count: value }),
                  icon: getPlatformIcon(platform.toLowerCase(), 'size-5'),
                  id: platform,
                  label: chartPlatformLabel(platform),
                  percent,
                  value: formatShare(percent),
                };
              })}
            />
          ) : null}
        </div>
      </Card>
    </WorkspaceSurface>
  );
}
