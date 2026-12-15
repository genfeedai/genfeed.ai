'use client';

import MetricCard from '@ui/card/metric-card/MetricCard';
import { Text } from '@ui/typography/text';
import { useNow } from '@web-components/events/countdown-clock';
import {
  type CountdownParts,
  countdownParts,
} from '@web-components/events/event-countdown';

export interface GiftDeadlineProps {
  at: string;
  label: string;
  /** Unit names in the page's language, in display order. */
  units: [keyof CountdownParts, string][];
}

/** Counts down to the event's deadline, then leaves the page. */
export function GiftDeadline({ at, label, units }: GiftDeadlineProps) {
  const now = useNow();
  const left = now === null ? null : Date.parse(at) - now;
  if (left !== null && left <= 0) return null;
  const parts = left === null ? null : countdownParts(left);
  return (
    <div className="mt-8 flex flex-col gap-3" role="timer">
      <Text as="p" size="sm" weight="semibold">
        {label}
      </Text>
      <ol className="flex flex-wrap gap-2">
        {units.map(([unit, name]) => (
          <li key={unit}>
            <MetricCard
              align="center"
              className="min-w-16"
              label={name}
              size="sm"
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
