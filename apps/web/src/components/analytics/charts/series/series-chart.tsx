'use client';

import Loading from '@ui/loading/default/Loading';
import { ChartEmptyState } from '@ui/primitives/chart-empty-state';
import { ColorSwatch } from '@ui/primitives/color-swatch';
import dynamic from 'next/dynamic';
import { useMemo } from 'react';
import type { SeriesChartProps } from '@/props/analytics/series-chart.props';

const SeriesChartCanvas = dynamic(
  () => import('./series-chart-canvas').then((m) => m.SeriesChartCanvas),
  { ssr: false },
);

function toNumber(value: number | string | null | undefined): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * A daily series chart for admin reports: overlaid areas or stacked bars over
 * any number of numeric series, with one value formatter for axis and tooltip.
 */
export function SeriesChart({
  ariaLabel,
  className,
  data,
  emptyLabel,
  height = 280,
  isLoading = false,
  series,
  valueFormatter,
  variant,
}: SeriesChartProps) {
  const config = useMemo(
    () =>
      Object.fromEntries(
        series.map((entry) => [
          entry.key,
          { color: entry.color, label: entry.label },
        ]),
      ),
    [series],
  );
  const hasSignal = useMemo(
    () =>
      data.some((point) =>
        series.some((entry) => toNumber(point[entry.key]) !== 0),
      ),
    [data, series],
  );

  if (isLoading) {
    return (
      <div style={{ height }}>
        <Loading className="h-full" layout="block" tone="primary" />
      </div>
    );
  }

  if (!hasSignal) {
    return (
      <div className="relative" style={{ height }}>
        <ChartEmptyState
          shape={variant === 'stackedBar' ? 'bars' : 'area'}
          title={emptyLabel}
        />
      </div>
    );
  }

  return (
    <div className={className}>
      <div className="mb-3 flex flex-wrap gap-4">
        {series.map((entry) => (
          <span
            key={entry.key}
            className="flex items-center gap-2 text-xs text-muted-foreground"
          >
            <ColorSwatch color={entry.color} size="xs" />
            {entry.label}
          </span>
        ))}
      </div>
      <SeriesChartCanvas
        ariaLabel={ariaLabel}
        config={config}
        data={data}
        height={height}
        series={series}
        valueFormatter={valueFormatter}
        variant={variant}
      />
    </div>
  );
}
