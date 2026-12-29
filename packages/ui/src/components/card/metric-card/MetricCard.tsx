'use client';

import { CardGap, CardPadding, CardVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { keyListItems } from '@genfeedai/helpers/ui/list/key-list-items';
import type {
  MetricCardAppearance,
  MetricCardProps,
  MetricCardSize,
  MetricCardTone,
  MetricSummaryItem,
  MetricSummaryProps,
} from '@genfeedai/props/cards/metric-card.props';
import { AnalyticsMetricLabel } from '@ui/analytics/metric-definition/AnalyticsMetricInfo';
import Card from '@ui/card/Card';
import { Skeleton } from '@ui/primitives/skeleton';
import { TrendingDown, TrendingUp } from 'lucide-react';
import { memo, type ReactElement, type ReactNode } from 'react';

const BODY_PADDING: Record<MetricCardSize, CardPadding> = {
  lg: CardPadding.LG,
  md: CardPadding.MD,
  sm: CardPadding.SM,
  xs: CardPadding.SM,
};

const VALUE_SIZE: Record<MetricCardSize, string> = {
  lg: 'text-4xl sm:text-5xl',
  md: 'text-3xl',
  sm: 'text-2xl',
  xs: 'text-lg',
};

// Each skeleton sits on the value's own text line and stays inside its line
// box, so the tile keeps the height it has once the number arrives.
const VALUE_SKELETON: Record<MetricCardSize, string> = {
  lg: 'h-8 w-24',
  md: 'h-6 w-16',
  sm: 'h-5 w-12',
  xs: 'h-4 w-10',
};

const LABEL_CLASS = 'text-xs font-medium text-muted-foreground';

const VALUE_CLASS = 'font-semibold tracking-tight tabular-nums';

const VALUE_TONE: Record<MetricCardTone, string> = {
  accent: 'text-accent-foreground',
  default: 'text-foreground',
  destructive: 'text-destructive',
  info: 'text-info',
  muted: 'text-muted-foreground',
  primary: 'text-primary',
  success: 'text-success',
  warning: 'text-warning',
};

function resolveValueContent(
  value: ReactNode,
  isLoading: boolean,
  size: MetricCardSize,
  unavailableLabel: string | undefined,
): ReactNode {
  if (isLoading) {
    return (
      <Skeleton
        aria-busy={false}
        aria-hidden="true"
        className={cn('inline-block rounded-sm', VALUE_SKELETON[size])}
      />
    );
  }

  if (unavailableLabel) {
    return (
      <>
        <span aria-hidden="true">-</span>
        <span className="sr-only">{unavailableLabel}</span>
      </>
    );
  }

  return value;
}

/**
 * Canonical metric tile for the whole app.
 *
 * **One component, states via props** — do not invent StatCard / KPICard /
 * SummaryMetricCard / raw metric divs:
 * - `appearance="tile"` (default) — framed {@link Card}: the value first and
 *   largest, the label under it
 * - `appearance="inset"` — the same tile as a recessed panel inside a card
 * - `appearance="inline"` — frameless value/label pair for {@link MetricSummary}
 * - `size` — xs / sm / md / lg scale only
 * - `align` — start (default) or center
 * - `tone` — state colour of the value and icon chip
 * - `trend` — optional; omit to hide
 * - `unavailableLabel` — no number to show: "-" on screen, the label for
 *   screen readers
 *
 * Surface frame is always {@link Card}.
 */
const MetricCard = memo(function MetricCard({
  align = 'start',
  analyticsMetric,
  analyticsMetricVariant,
  appearance = 'tile',
  className,
  icon: _Icon,
  isLoading = false,
  isTrendNeutral = false,
  label,
  size = 'md',
  tone = 'default',
  trend,
  trendLabel,
  unavailableLabel,
  value,
}: MetricCardProps): ReactElement {
  const hasTrend = typeof trend === 'number' && Number.isFinite(trend);
  const roundedTrend = hasTrend ? Math.round(trend * 10) / 10 : 0;
  const normalizedTrend = roundedTrend === 0 ? 0 : roundedTrend;
  const isPositiveTrend = hasTrend && normalizedTrend > 0;
  const isNegativeTrend = hasTrend && normalizedTrend < 0;
  const TrendIcon = isPositiveTrend
    ? TrendingUp
    : isNegativeTrend
      ? TrendingDown
      : null;

  const labelNode = analyticsMetric ? (
    <AnalyticsMetricLabel
      metric={analyticsMetric}
      variant={analyticsMetricVariant}
    >
      {label}
    </AnalyticsMetricLabel>
  ) : (
    label
  );

  const valueNode = (
    <div
      className={cn(
        'flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1',
        align === 'center' && 'justify-center',
      )}
    >
      {/* ui-guard-allow:inline-message-hand-built -- tinted metric value, not a message */}
      <p className={cn(VALUE_CLASS, VALUE_SIZE[size], VALUE_TONE[tone])}>
        {resolveValueContent(value, isLoading, size, unavailableLabel)}
      </p>

      {hasTrend && !isLoading ? (
        // ui-guard-allow:inline-message-hand-built -- percentage trend delta, data not a message
        <span
          className={cn(
            'inline-flex items-center gap-1 text-xs font-medium tabular-nums',
            isTrendNeutral || !TrendIcon
              ? 'text-muted-foreground'
              : isPositiveTrend
                ? 'text-success'
                : 'text-destructive',
          )}
        >
          {TrendIcon ? (
            <TrendIcon className="size-3.5" aria-hidden="true" />
          ) : null}
          {isPositiveTrend ? '+' : ''}
          {normalizedTrend}%
          {trendLabel ? (
            <span className="font-normal text-muted-foreground">
              {trendLabel}
            </span>
          ) : null}
        </span>
      ) : null}
    </div>
  );

  if (appearance === 'inline') {
    return (
      <span
        aria-busy={isLoading || undefined}
        className={cn('inline-flex items-baseline gap-1.5', className)}
        data-testid="metric-card"
        data-appearance="inline"
      >
        {/* ui-guard-allow:inline-message-hand-built -- tinted metric value, not a message */}
        <span className={cn('font-medium tabular-nums', VALUE_TONE[tone])}>
          {resolveValueContent(value, isLoading, 'sm', unavailableLabel)}
        </span>
        <span className="text-muted-foreground">{labelNode}</span>
      </span>
    );
  }

  return (
    <Card
      bodyClassName="h-full"
      gap={CardGap.NONE}
      padding={BODY_PADDING[size]}
      variant={appearance === 'inset' ? CardVariant.INSET : undefined}
      className={cn('h-full', className)}
      data-testid="metric-card"
      data-appearance={appearance}
      // The label and icon stay on screen while the value loads; only the
      // value is a skeleton. The tile announces itself as busy once.
      aria-busy={isLoading || undefined}
    >
      <div
        className={cn(
          'flex items-start justify-between gap-3',
          align === 'center' && 'justify-center',
        )}
      >
        {valueNode}
      </div>

      <p
        className={cn(
          LABEL_CLASS,
          'mt-1.5',
          align === 'center' && 'text-center',
        )}
      >
        {labelNode}
      </p>
    </Card>
  );
});

/**
 * Dense multi-metric strip spaced by layout gap rather than punctuation separators.
 * Prefer this over nesting {@link MetricCardGrid} of tiny tiles inside a surface.
 */
export function MetricSummary({
  className,
  items,
  'data-testid': dataTestId = 'metric-summary',
}: MetricSummaryProps): ReactElement | null {
  if (items.length === 0) {
    return null;
  }

  return (
    <p
      className={cn(
        'inline-flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground',
        className,
      )}
      data-testid={dataTestId}
    >
      {keyListItems(items, (item) => item.label).map(({ item, key }) => (
        <MetricCard
          key={key}
          appearance="inline"
          label={item.label}
          value={item.value}
        />
      ))}
    </p>
  );
}

export default MetricCard;
export type {
  MetricCardAppearance,
  MetricCardProps,
  MetricCardSize,
  MetricCardTone,
  MetricSummaryItem,
  MetricSummaryProps,
};
