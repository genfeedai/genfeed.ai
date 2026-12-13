'use client';

import type { GenerationPlaceholderProps } from '@genfeedai/props/ui/feedback/generation-placeholder.props';
import { cn } from '@helpers/formatting/cn/cn.util';
import { estimateGenerationPercent } from '@helpers/generation-eta.helper';
import { useState, useSyncExternalStore } from 'react';
import {
  readGenerationClockTick,
  subscribeGenerationClock,
  subscribeNothing,
} from './generation-clock';

function toEpochMs(startedAt: GenerationPlaceholderProps['startedAt']): number {
  return typeof startedAt === 'number'
    ? startedAt
    : Date.parse(startedAt ?? '');
}

function readPercent(
  start: number,
  estimatedDurationMs: number | undefined,
  progress: number | undefined,
): number {
  return estimateGenerationPercent({
    elapsedMs: Number.isFinite(start) ? Date.now() - start : 0,
    estimatedDurationMs,
    progress,
  });
}

/**
 * The tile a generated image or video occupies while it is made: the media's
 * shape, a drifting dot grid, and an estimated percentage in the corner. One
 * component for the agent, Studio and the MCP cards, so a generation looks the
 * same wherever it runs. The percentage never moves backwards, even when a
 * reported value regresses. Only the pill is the progressbar, so overlay
 * content (status line, Cancel) stays operable for assistive technology.
 */
export default function GenerationPlaceholder({
  label,
  startedAt,
  estimatedDurationMs,
  progress,
  aspectRatio,
  children,
  className,
}: GenerationPlaceholderProps) {
  const start = toEpochMs(startedAt);
  const isTimed = Number.isFinite(start);
  // Re-renders on the shared clock's tick; the time itself is read below.
  useSyncExternalStore(
    isTimed ? subscribeGenerationClock : subscribeNothing,
    readGenerationClockTick,
    readGenerationClockTick,
  );
  const current = readPercent(start, estimatedDurationMs, progress);

  // The highest value shown so far, so a regressed report never moves it back.
  const [peak, setPeak] = useState(current);
  if (current > peak) setPeak(current);
  const shown = Math.max(peak, current);

  return (
    <div
      className={cn(
        'relative isolate w-full overflow-hidden rounded-card bg-foreground/5',
        !aspectRatio && 'h-full',
        className,
      )}
      data-slot="generation-placeholder"
      style={aspectRatio ? { aspectRatio } : undefined}
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 text-foreground/20 motion-safe:animate-generation-dots"
        data-motion="allow"
        style={{
          backgroundImage:
            'radial-gradient(currentColor 1px, transparent 1.25px)',
          backgroundSize: '9px 9px',
          maskImage:
            'radial-gradient(closest-side, black, rgb(0 0 0 / 0.35) 55%, transparent)',
          maskPosition: '85% 85%',
          maskRepeat: 'no-repeat',
          maskSize: '140% 140%',
        }}
      />
      {children ? (
        <div className="absolute inset-0 flex items-center justify-center p-3">
          {children}
        </div>
      ) : null}
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={shown}
        aria-valuetext={`${shown}%`}
        className="absolute right-3 bottom-3 rounded-full border border-border bg-background/80 px-3 py-1 text-sm text-muted-foreground tabular-nums"
      >
        {shown}%
      </div>
    </div>
  );
}
