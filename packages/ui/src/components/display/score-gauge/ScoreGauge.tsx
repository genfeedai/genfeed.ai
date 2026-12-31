import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { ReactElement, ReactNode } from 'react';

export type ScoreGaugeTone = 'destructive' | 'info' | 'success' | 'warning';

export interface ScoreGaugeProps {
  /** Shown inside the empty gauge while there is no score. */
  children?: ReactNode;
  className?: string;
  /** Names the score for screen readers. */
  label: string;
  /** 0 to 100, or `null` while there is no score. */
  score: number | null;
  tone: ScoreGaugeTone;
}

const TONE_CLASS: Record<ScoreGaugeTone, string> = {
  destructive: 'text-destructive',
  info: 'text-info',
  success: 'text-success',
  warning: 'text-warning',
};

const ARC = 'M8 58 A48 48 0 0 1 104 58';

/** A half-circle gauge that fills with a score out of 100. */
export default function ScoreGauge({
  children,
  className,
  label,
  score,
  tone,
}: ScoreGaugeProps): ReactElement {
  const hasScore = score !== null;
  const meterProps = hasScore
    ? {
        'aria-label': label,
        'aria-valuemax': 100,
        'aria-valuemin': 0,
        'aria-valuenow': score,
        role: 'meter',
      }
    : {};

  return (
    <div
      className={cn('relative w-28 shrink-0', className)}
      data-slot="score-gauge"
      {...meterProps}
    >
      <svg
        aria-hidden="true"
        className={cn('block w-full', TONE_CLASS[tone])}
        fill="none"
        strokeLinecap="round"
        strokeWidth={8}
        viewBox="0 0 112 66"
      >
        <path className="stroke-border" d={ARC} />
        {score ? (
          <path
            className="motion-safe:transition-[stroke-dasharray] motion-safe:duration-300"
            d={ARC}
            pathLength={100}
            stroke="currentColor"
            strokeDasharray={`${score} 200`}
          />
        ) : null}
      </svg>
      <div className="absolute inset-x-0 bottom-0 flex h-7 items-center justify-center">
        {hasScore ? (
          <span
            className={cn(
              'text-2xl font-semibold tabular-nums',
              TONE_CLASS[tone],
            )}
          >
            {score}
          </span>
        ) : (
          children
        )}
      </div>
    </div>
  );
}
