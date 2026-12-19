import { projectCronOccurrences } from '@genfeedai/helpers/automation/schedule-occurrences.helper';
import { getNextMillis } from 'bullmq';
import { describe, expect, it } from 'vitest';
import { computeNextRunAtOrThrow } from './cron-schedule.util';

/** The instants BullMQ's job scheduler would plan, one after another. */
function scheduledByBullMq(
  pattern: string,
  tz: string,
  from: Date,
  count: number,
): string[] {
  const planned: string[] = [];
  let last = from.getTime() - 1;
  while (planned.length < count) {
    const next = getNextMillis(last, { pattern, tz });
    if (next === undefined) {
      break;
    }
    planned.push(new Date(next).toISOString());
    last = next;
  }
  return planned;
}

describe('calendar projection', () => {
  it.each([
    ['0 9 * * *', 'Europe/Paris', '2026-03-27T00:00:00Z'],
    ['30 2 * * *', 'Europe/Paris', '2026-03-27T00:00:00Z'],
    ['30 2 * * *', 'Europe/Paris', '2026-10-23T00:00:00Z'],
    ['0 * * * *', 'America/New_York', '2026-03-08T00:00:00Z'],
    ['0 * * * *', 'America/New_York', '2026-11-01T00:00:00Z'],
    ['*/15 1-3 * * *', 'America/New_York', '2026-11-01T00:00:00Z'],
    ['0 18 * * 0', 'Asia/Kathmandu', '2026-12-01T00:00:00Z'],
    ['0 9 1,15 * 1-5', 'UTC', '2026-12-01T00:00:00Z'],
  ])('matches the scheduler for %s in %s from %s', (cron, timezone, start) => {
    const from = new Date(start);
    const projected = projectCronOccurrences(cron, timezone, {
      from,
      limit: 30,
      to: new Date('2028-01-01T00:00:00Z'),
    }).map((date) => date.toISOString());

    expect(projected).toHaveLength(30);
    expect(projected).toEqual(scheduledByBullMq(cron, timezone, from, 30));
  });

  it('starts with the next run the schedules list shows', () => {
    const [first] = projectCronOccurrences('17 6 * * *', 'Europe/Paris', {
      from: new Date(),
      limit: 1,
      to: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
    });

    expect(first).toEqual(
      computeNextRunAtOrThrow('17 6 * * *', 'Europe/Paris'),
    );
  });
});
