'use client';

import { ChartContainer, ChartTooltipContent } from '@ui/charts';
import { ChartEmptyState } from '@ui/primitives/chart-empty-state';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { LinkClicksChartProps } from '@/features/analytics/props/analytics-links.props';
import { fillLinkClickDays } from './link-click-days.helper';

export default function LinkClicksChart({
  days,
  endDate,
  startDate,
}: LinkClicksChartProps) {
  const translate = useTranslations('pages.analytics.links');
  const points = useMemo(
    () => fillLinkClickDays(days, startDate, endDate),
    [days, endDate, startDate],
  );

  if (!days.some((day) => day.clicks > 0)) {
    return (
      <div className="relative h-60">
        <ChartEmptyState shape="line" title={translate('noClicks')} />
      </div>
    );
  }

  // A line needs two points; a single day shows as a dot.
  const hasDot = points.length === 1;

  return (
    <ChartContainer
      config={{
        clicks: { color: 'var(--foreground)', label: translate('clicks') },
        uniqueClicks: {
          color: 'var(--accent-rose)',
          label: translate('uniqueClicks'),
        },
      }}
      height={240}
    >
      <LineChart
        data={points}
        accessibilityLayer
        margin={{ left: 0, right: 12 }}
      >
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="date"
          tickFormatter={(value: string) => value.slice(5)}
          minTickGap={30}
        />
        <YAxis allowDecimals={false} width={40} />
        <Tooltip content={<ChartTooltipContent />} />
        <Legend />
        <Line
          dataKey="clicks"
          name={translate('clicks')}
          type="monotone"
          stroke="var(--color-clicks)"
          dot={hasDot}
        />
        <Line
          dataKey="uniqueClicks"
          name={translate('uniqueClicks')}
          type="monotone"
          stroke="var(--color-uniqueClicks)"
          dot={hasDot}
        />
      </LineChart>
    </ChartContainer>
  );
}
