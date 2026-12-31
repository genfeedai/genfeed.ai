import { describe, expect, it } from 'vitest';
import { PLATFORM_SCHEDULE_CATALOG } from './platform-schedules.constants';

/** Minutes of the hour for tasks that fire every hour or every few hours. */
function recurringMinutes(pattern: string): number[] {
  const fields = pattern.split(' ');
  const [minute, hour, day] = fields.slice(-5);
  if (day !== '*' || (hour !== '*' && !hour?.startsWith('*/'))) return [];
  return /^\d+(,\d+)*$/.test(minute ?? '')
    ? (minute ?? '').split(',').map(Number)
    : [];
}

describe('platform schedule spread (#14293)', () => {
  const minutes = Object.entries(PLATFORM_SCHEDULE_CATALOG).flatMap(
    ([task, { pattern }]) =>
      recurringMinutes(pattern).map((minute) => ({ minute, task })),
  );

  it('checks platform balances every hour, independently of dashboard traffic', () => {
    expect(PLATFORM_SCHEDULE_CATALOG['provider-balance-check']).toEqual({
      pattern: '47 * * * *',
      timezone: 'UTC',
    });
  });

  // Data is deleted on day 6 of the 7 YouTube allows, so one missed run a day
  // is one too many.
  it('looks for YouTube data to delete four times an hour', () => {
    expect(
      minutes.filter(({ task }) => task === 'youtube-data-retention'),
    ).toHaveLength(4);
  });

  it('keeps hourly tasks off the hour, when customer schedules fire', () => {
    expect(minutes.length).toBeGreaterThan(0);
    expect(minutes.filter(({ minute }) => minute === 0)).toEqual([]);
  });

  it('gives each hourly task a minute of its own', () => {
    const shared = minutes.filter(({ minute, task }) =>
      minutes.some((other) => other.minute === minute && other.task !== task),
    );
    expect(shared).toEqual([]);
  });
});
