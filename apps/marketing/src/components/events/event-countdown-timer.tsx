'use client';

import { cn } from '@genfeedai/helpers';
import { Badge } from '@ui/primitives/badge';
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
 * hours. On the server it holds its space with dashes.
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
      <div className="flex min-h-5 flex-wrap items-center gap-2">
        <Text as="p" size="sm" weight="semibold">
          {state ? heading(state.phase, state.year, labels) : labels.order}
        </Text>
        {badge ? (
          <Badge
            className={cn(isLastCall && 'motion-safe:animate-pulse')}
            shape="pill"
            variant={isLastCall ? 'destructive' : 'warning'}
          >
            {badge}
          </Badge>
        ) : null}
      </div>
      <ol className="flex gap-2">
        {UNITS.map((unit) => (
          <li
            className={cn(
              'flex min-w-16 flex-col items-center rounded-xl border bg-card/60 px-3 py-2 backdrop-blur-sm',
              isLastCall ? 'border-destructive/50' : 'border-border',
            )}
            key={unit}
          >
            <span
              className={cn(
                'font-mono text-3xl font-semibold tabular-nums leading-none',
                isLastCall && 'text-destructive',
              )}
            >
              {parts ? String(parts[unit]).padStart(2, '0') : '--'}
            </span>
            <span className="mt-1.5 text-2xs uppercase tracking-label text-muted-foreground">
              {labels.units[unit]}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
