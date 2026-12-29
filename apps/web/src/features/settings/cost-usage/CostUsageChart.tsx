'use client';

import { ChartContainer, ChartTooltipContent } from '@ui/charts';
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

interface CostUsageChartProps {
  daily: Array<{
    date: string;
    generationCount: number;
    usageShare: number;
  }>;
  label: string;
  metric: 'usageShare' | 'generationCount';
}

export function CostUsageChart({ daily, label, metric }: CostUsageChartProps) {
  return (
    <ChartContainer
      className="rounded-none border-0 bg-transparent p-0 shadow-none"
      height={240}
      config={{
        [metric]: {
          color: 'hsl(var(--foreground))',
          label,
        },
      }}
      aria-label={label}
    >
      {metric === 'usageShare' ? (
        <AreaChart data={daily}>
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
          <XAxis
            dataKey="date"
            tick={{ fill: 'hsl(var(--muted-foreground))' }}
            tickFormatter={(date: string) => date.slice(5)}
            minTickGap={30}
          />
          <YAxis
            tick={{ fill: 'hsl(var(--muted-foreground))' }}
            width={45}
            unit="%"
          />
          <Tooltip
            content={
              <ChartTooltipContent valueFormatter={(value) => `${value}%`} />
            }
          />
          <Area
            dataKey={metric}
            type="monotone"
            stroke="hsl(var(--foreground))"
            fill="hsl(var(--foreground))"
            fillOpacity={0.12}
          />
        </AreaChart>
      ) : (
        <BarChart data={daily}>
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
          <XAxis
            dataKey="date"
            tick={{ fill: 'hsl(var(--muted-foreground))' }}
            tickFormatter={(date: string) => date.slice(5)}
            minTickGap={30}
          />
          <YAxis
            tick={{ fill: 'hsl(var(--muted-foreground))' }}
            width={45}
            allowDecimals={false}
          />
          <Tooltip content={<ChartTooltipContent />} />
          <Bar
            dataKey={metric}
            fill="hsl(var(--foreground))"
            fillOpacity={0.6}
            radius={[3, 3, 0, 0]}
          />
        </BarChart>
      )}
    </ChartContainer>
  );
}
