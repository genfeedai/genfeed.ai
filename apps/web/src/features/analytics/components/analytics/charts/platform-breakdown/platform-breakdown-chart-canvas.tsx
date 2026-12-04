'use client';

import { formatFullNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import { ChartContainer, ChartTooltipContent } from '@ui/charts';
import type { PieLabelRenderProps } from 'recharts';
import { Cell, Pie, PieChart, Tooltip } from 'recharts';
import {
  chartPlatformColor,
  chartPlatformLabel,
} from '@/features/analytics/components/analytics/charts/chart-theme';

type PlatformBreakdownLabelEntry = {
  payload?: { total?: number };
  value: number;
};

function renderLabel(entry: PieLabelRenderProps): string {
  const { payload, value } = entry as PlatformBreakdownLabelEntry;
  const total = payload?.total ?? 0;
  const percentage = total > 0 ? ((value / total) * 100).toFixed(1) : '0.0';
  return `${percentage}%`;
}

interface PlatformBreakdownChartCanvasProps {
  data: Array<{
    platform: string;
    total: number;
    value: number;
  }>;
}

export function PlatformBreakdownChartCanvas({
  data,
}: PlatformBreakdownChartCanvasProps) {
  return (
    <ChartContainer
      config={Object.fromEntries(
        data.map((item) => [
          item.platform,
          {
            color: chartPlatformColor(item.platform),
            label: chartPlatformLabel(item.platform),
          },
        ]),
      )}
      className="h-full border-0 bg-transparent p-0 shadow-none"
      height="100%"
      style={{ minWidth: 0 }}
    >
      <PieChart>
        <Pie
          data={data}
          cx="50%"
          cy="50%"
          labelLine={false}
          label={renderLabel}
          outerRadius={80}
          fill="hsl(var(--muted-foreground))"
          dataKey="value"
        >
          {data.map((entry) => (
            <Cell
              key={entry.platform}
              fill={chartPlatformColor(entry.platform)}
            />
          ))}
        </Pie>

        <Tooltip
          content={
            <ChartTooltipContent
              labelFormatter={(_label, payload) =>
                chartPlatformLabel(
                  String(payload?.[0]?.payload?.platform ?? ''),
                )
              }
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
      </PieChart>
    </ChartContainer>
  );
}
