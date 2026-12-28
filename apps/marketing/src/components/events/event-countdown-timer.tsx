'use client';

import { cn } from '@genfeedai/helpers';
import MetricCard from '@ui/card/metric-card/MetricCard';
import { Badge } from '@ui/primitives/badge';
import { StatusDot } from '@ui/primitives/status-dot';
import { Text } from '@ui/typography/text';
import { useNow } from './countdown-clock';
import {
  type CountdownParts,
  type CountdownPhase,
  countdownParts,
  type DatedEvent,
  resolveCountdown,
} from './event-countdown';

export interface EventCountdownLabels {
  /** Before the cutoff. */
  order: string;
  /** After the cutoff, before the day. */
  late: string;
  /** After the day; `{year}` is next year's. */
  next: string;
  lastCall: string;
  /** `{n}` is the days left. */
  daysLeft: string;
  units: Record<keyof CountdownParts, string>;
}

export interface EventCountdownTimerProps {
  className?: string;
  event: DatedEvent;
  labels: EventCountdownLabels;
}

const UNITS: (keyof CountdownParts)[] = ['days', 'hours', 'minutes', 'seconds'];

function heading(
  phase: CountdownPhase,
  year: number,
  labels: EventCountdownLabels,
) {
  if (phase === 'late') return labels.late;
  if (phase === 'next') return labels.next.replace('{year}', String(year));
  return labels.order;
}

/**
 * The hero countdown of a dated event: to the order cutoff, then to the day,
 * then to next year's. It turns orange two weeks out and red in the last 48
 * hours. On the server it holds its space with dashes. On a phone the badge has
 * a row of its own, kept when there is no badge to show: the server cannot know
 * the phase, and a row that comes or goes when the clock starts would move the
 * buttons below from under a visitor's finger.
 */
export function EventCountdownTimer({
  className,
  event,
  labels,
}: EventCountdownTimerProps) {
  const now = useNow();
  const state = now === null ? null : resolveCountdown(event, now);
  if (state?.phase === 'live') return null;

  const parts = state ? countdownParts(state.msLeft) : null;
  const isLastCall = state?.phase === 'lastCall';
  const badge = isLastCall
    ? labels.lastCall
    : state?.phase === 'closing' && parts
      ? labels.daysLeft.replace('{n}', String(parts.days))
      : null;

  return (
    <div
      className={cn('flex flex-col gap-3', className)}
      data-countdown-phase={state?.phase ?? 'pending'}
      role="timer"
    >
      <div className="flex min-h-5 flex-col items-start gap-2 sm:flex-row sm:items-center">
        <Text as="p" size="sm" weight="semibold">
          {state ? heading(state.phase, state.year, labels) : labels.order}
        </Text>
        {badge ? (
          <Badge
            icon={
              isLastCall ? (
                <StatusDot isPulsing size="xs" tone="current" />
              ) : undefined
            }
            shape="pill"
            variant={isLastCall ? 'destructive' : 'warning'}
          >
            {badge}
          </Badge>
        ) : (
          <Badge
            aria-hidden="true"
            className="invisible"
            shape="pill"
            variant="warning"
          >
            {labels.daysLeft.replace('{n}', '--')}
          </Badge>
        )}
      </div>
      <ol className="flex gap-2">
        {UNITS.map((unit) => (
          <li key={unit}>
            <MetricCard
              align="center"
              className="min-w-16"
              label={labels.units[unit]}
              size="sm"
              tone={isLastCall ? 'destructive' : 'default'}
              // An element, not a string: MetricCard counts strings up from 0.
              value={
                <span>
                  {parts ? String(parts[unit]).padStart(2, '0') : '--'}
                </span>
              }
            />
          </li>
        ))}
      </ol>
    </div>
  );
}
