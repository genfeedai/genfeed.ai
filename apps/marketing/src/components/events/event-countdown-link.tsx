'use client';

import { cn } from '@genfeedai/helpers';
import { Badge } from '@ui/primitives/badge';
import { ArrowRight, Gift } from 'lucide-react';
import Link from 'next/link';
import { useNow } from './countdown-clock';
import { countdownParts, nearestOpenCutoff } from './event-countdown';

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * Points every other landing page to the soonest dated event in its last 30
 * days before the order cutoff. Nothing outside that window.
 */
export function EventCountdownLink({ className }: { className?: string }) {
  const now = useNow();
  const state = now === null ? null : nearestOpenCutoff(now);
  if (!state) return null;

  const { days, hours, minutes, seconds } = countdownParts(state.msLeft);
  const isLastCall = state.phase === 'lastCall';
  const time = `${days ? `${days}d ` : ''}${pad(hours)}h ${pad(minutes)}m${
    isLastCall ? ` ${pad(seconds)}s` : ''
  }`;

  return (
    <Link
      className={cn(
        'group inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-full border px-4 py-2 text-sm transition-colors hover:bg-accent',
        isLastCall ? 'border-destructive/50' : 'border-border',
        className,
      )}
      data-countdown-phase={state.phase}
      href={state.event.href}
    >
      <Gift aria-hidden="true" className="size-4 shrink-0 text-primary" />
      <span>{state.event.label} orders close in</span>
      <span
        className={cn(
          'font-mono font-semibold tabular-nums',
          isLastCall && 'text-destructive',
        )}
        role="timer"
      >
        {time}
      </span>
      {isLastCall ? (
        <Badge shape="pill" variant="destructive">
          Last chance
        </Badge>
      ) : null}
      <ArrowRight
        aria-hidden="true"
        className="size-4 shrink-0 transition-transform group-hover:translate-x-0.5"
      />
    </Link>
  );
}
