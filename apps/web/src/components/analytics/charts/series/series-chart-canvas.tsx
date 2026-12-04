'use client';

import { formatChartDate } from '@genfeedai/helpers/formatting/format/format.helper';
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltipContent,
} from '@ui/charts';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { SeriesChartProps } from '@/props/analytics/series-chart.props';

const AXIS_TICK = { fill: 'hsl(var(--muted-foreground))' };

function toNumber(value: number | string | null | undefined): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

interface SeriesChartCanvasProps {
  ariaLabel: string;
  config: ChartConfig;
  data: SeriesChartProps['data'];
  height: number;
  series: SeriesChartProps['series'];
  valueFormatter: SeriesChartProps['valueFormatter'];
  variant: SeriesChartProps['variant'];
}

export function SeriesChartCanvas({
  ariaLabel,
  config,
  data,
  height,
  series,
  valueFormatter,
  variant,
}: SeriesChartCanvasProps) {
  const axes = (
    <>
      <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
      <XAxis
        dataKey="date"
        tick={AXIS_TICK}
        tickFormatter={formatChartDate}
        minTickGap={32}
      />
      <YAxis tick={AXIS_TICK} width={56} tickFormatter={valueFormatter} />
      <Tooltip
        content={
          <ChartTooltipContent
            labelFormatter={(label) =>
              typeof label === 'string' ? formatChartDate(label) : label
            }
            valueFormatter={(value) => valueFormatter(toNumber(value))}
          />
        }
      />
    </>
  );

  return (
    <ChartContainer
      aria-label={ariaLabel}
      className="rounded-none border-0 bg-transparent p-0 shadow-none"
      config={config}
      height={height}
    >
      {variant === 'area' ? (
        <AreaChart data={[...data]}>
          {axes}
          {series.map((entry) => (
            <Area
              key={entry.key}
              dataKey={entry.key}
              fill={entry.color}
              fillOpacity={0.1}
              stroke={entry.color}
              strokeWidth={2}
              type="monotone"
            />
          ))}
        </AreaChart>
      ) : (
        <BarChart data={[...data]}>
          {axes}
          {series.map((entry) => (
            <Bar
              key={entry.key}
              dataKey={entry.key}
              fill={entry.color}
              stackId="total"
            />
          ))}
        </BarChart>
      )}
    </ChartContainer>
  );
}
