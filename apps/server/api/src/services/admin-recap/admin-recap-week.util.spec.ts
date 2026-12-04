import { completedUtcWeek } from '@api/services/admin-recap/admin-recap-week.util';

describe('completedUtcWeek', () => {
  it('returns the Monday-to-Monday week that just ended on a Monday morning', () => {
    const week = completedUtcWeek(new Date('2026-11-30T06:00:00.000Z'));

    expect(week.weekStart.toISOString()).toBe('2026-11-23T00:00:00.000Z');
    expect(week.weekEnd.toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(week.previousStart.toISOString()).toBe('2026-11-16T00:00:00.000Z');
  });

  it('stays on the same week until the next Monday starts', () => {
    const sunday = completedUtcWeek(new Date('2026-12-06T23:59:59.999Z'));
    const monday = completedUtcWeek(new Date('2026-12-07T00:00:00.000Z'));

    expect(sunday.weekEnd.toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(monday.weekEnd.toISOString()).toBe('2026-12-07T00:00:00.000Z');
  });
});
