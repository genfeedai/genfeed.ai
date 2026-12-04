'use client';

import {
  formatCompactNumberIntl,
  formatFullNumber,
} from '@genfeedai/helpers/formatting/format/format.helper';
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltipContent,
} from '@ui/charts';
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis } from 'recharts';
import {
  chartAxisStroke,
  chartAxisTick,
  chartGridStroke,
} from '@/features/analytics/components/analytics/charts/chart-theme';

function formatBrandName(name: string): string {
  return name.length > 15 ? `${name.substring(0, 15)}…` : name;
}

interface BrandPerformanceChartCanvasProps {
  activeMetric: 'engagement' | 'posts' | 'views';
  chartConfig: ChartConfig;
  data: Array<{
    engagement: number;
    name: string;
    posts: number;
    views: number;
  }>;
  fill: string;
}

export function BrandPerformanceChartCanvas({
  activeMetric,
  chartConfig,
  data,
  fill,
}: BrandPerformanceChartCanvasProps) {
  return (
    <ChartContainer
      config={chartConfig}
      className="h-full border-0 bg-transparent p-0 shadow-none"
      height="100%"
      style={{ minWidth: 0 }}
    >
      <BarChart
        data={data}
        margin={{ bottom: 60, left: 20, right: 30, top: 5 }}
      >
        <CartesianGrid
          strokeDasharray="0"
          stroke={chartGridStroke}
          vertical={false}
        />
        <XAxis
          dataKey="name"
          angle={-45}
          textAnchor="end"
          height={80}
          tick={chartAxisTick}
          tickFormatter={formatBrandName}
          stroke={chartAxisStroke}
        />
        <YAxis
          tick={chartAxisTick}
          tickFormatter={formatCompactNumberIntl}
          stroke={chartAxisStroke}
        />
        <Tooltip
          content={
            <ChartTooltipContent
              labelFormatter={(label) => String(label)}
              valueFormatter={(value) =>
                formatFullNumber(
                  typeof value === 'number'
                    ? value
                    : typeof value === 'string'
                      ? Number(value)
                      : undefined,
                )
              }
            />
          }
        />
        <Bar
          dataKey={activeMetric}
          fill={fill}
          radius={[8, 8, 0, 0]}
          maxBarSize={60}
        />
      </BarChart>
    </ChartContainer>
  );
}
