'use client';
import type { AnalyticsStat } from '@genfeedai/contracts/interfaces/analytics/analytics-ui.interface';
import { cn } from '@helpers/formatting/cn/cn.util';
import MetricCard from '@ui/card/metric-card/MetricCard';
import { MetricCardGrid } from '@ui/dashboard/MetricCardGrid';
import { EmptyState } from '@ui/primitives/empty-state';

export interface PostDetailAnalyticsProps {
  stats: AnalyticsStat[];
  className?: string;
  variant?: 'grid' | 'inline';
  showEmptyState?: boolean;
  emptyStateLabel?: string;
}

/**
 * Shared analytics display component for post detail pages.
 * Used in both main content area and sidebar across all apps.
 */
export default function PostDetailAnalytics({
  stats,
  className,
  variant = 'grid',
  showEmptyState = true,
  emptyStateLabel = 'No analytics found',
}: PostDetailAnalyticsProps) {
  if (stats.length === 0) {
    if (!showEmptyState) {
      return null;
    }

    return (
      <EmptyState
        surface="card"
        title={emptyStateLabel}
        className={className}
      />
    );
  }

  if (variant === 'inline') {
    return (
      <div className={cn('flex flex-wrap gap-4', className)}>
        {stats.map((stat) => (
          <div key={stat.label} className="flex items-center gap-2 text-sm">
            <stat.icon className={cn('w-4 h-4', stat.accent)} />
            <span className="text-foreground/70">{stat.label}:</span>
            <span className="font-semibold">
              {stat.unavailableLabel ?? stat.value}
            </span>
          </div>
        ))}
      </div>
    );
  }

  // Five stats (views, likes, comments, shares, engagement) sit on one row
  // instead of wrapping as three and two.
  if (stats.length === 5) {
    return (
      <div className={cn('@container', className)}>
        <div
          className="grid grid-cols-2 gap-3 @[36rem]:grid-cols-5"
          data-testid="metric-card-grid"
        >
          {stats.map((stat) => (
            <MetricCard
              key={stat.label}
              icon={stat.icon}
              label={stat.label}
              unavailableLabel={stat.unavailableLabel}
              value={stat.value}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <MetricCardGrid className={className} columns={3}>
      {stats.map((stat) => (
        <MetricCard
          key={stat.label}
          icon={stat.icon}
          label={stat.label}
          unavailableLabel={stat.unavailableLabel}
          value={stat.value}
        />
      ))}
    </MetricCardGrid>
  );
}
