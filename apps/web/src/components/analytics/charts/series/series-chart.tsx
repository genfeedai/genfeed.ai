'use client';

import { ChartEmptyState } from '@ui/primitives/chart-empty-state';
import Spinner from '@ui/primitives/spinner';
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
      <div className="flex items-center justify-center" style={{ height }}>
        <Spinner className="size-8 text-primary" />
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
            <span
              aria-hidden="true"
              className="size-2.5 rounded-full"
              style={{ backgroundColor: entry.color }}
            />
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
