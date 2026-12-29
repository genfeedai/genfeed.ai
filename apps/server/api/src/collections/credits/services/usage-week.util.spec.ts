import {
  buildUsageWeekGrant,
  getUsageWeek,
  getWeekCredits,
  readUsageWeek,
  type UsagePeriodWindow,
  usageWeekReferenceId,
} from '@api/collections/credits/services/usage-week.util';
import { describe, expect, it } from 'vitest';

const period = (start: string, end: string, months = 1): UsagePeriodWindow => ({
  end: new Date(end),
  months,
  start: new Date(start),
});

/** Every week of a period, walked the way the sweep walks it. */
function weeksOf(window: UsagePeriodWindow): string[][] {
  const weeks: string[][] = [];
  let at = window.start;
  while (at < window.end) {
    const week = getUsageWeek(window, at);
    weeks.push([
      week.startsAt.toISOString().slice(0, 10),
      week.endsAt.toISOString().slice(0, 10),
    ]);
    at = week.endsAt;
  }
  return weeks;
}

describe('getUsageWeek', () => {
  it.each([
    [28, '2026-02-01', '2026-03-01', '2026-02-22'],
    [29, '2028-02-01', '2028-03-01', '2028-02-22'],
    [30, '2026-04-01', '2026-05-01', '2026-04-22'],
    [31, '2026-03-01', '2026-04-01', '2026-03-22'],
  ])(
    'splits a %i-day month into four weeks, the last to the month end',
    (_days, start, end, lastStart) => {
      const weeks = weeksOf(period(start, end));

      expect(weeks).toHaveLength(4);
      expect(weeks[0]?.[0]).toBe(start);
      expect(weeks[3]).toEqual([lastStart, end]);
    },
  );

  it('starts the next week exactly when the last one ends', () => {
    const window = period('2026-03-10T15:30:00Z', '2026-04-10T15:30:00Z');

    expect(
      getUsageWeek(window, new Date('2026-03-17T15:29:59.999Z')).indexInMonth,
    ).toBe(0);
    expect(getUsageWeek(window, new Date('2026-03-17T15:30:00Z'))).toEqual({
      endsAt: new Date('2026-03-24T15:30:00Z'),
      indexInMonth: 1,
      startsAt: new Date('2026-03-17T15:30:00Z'),
    });
  });

  it('gives a yearly period twelve months of four weeks with no gap', () => {
    const weeks = weeksOf(period('2026-01-31', '2027-01-31', 12));

    expect(weeks).toHaveLength(48);
    weeks.slice(1).forEach((week, index) => {
      expect(week[0]).toBe(weeks[index]?.[1]);
    });
    // Months keep the billing day, or the last day of a shorter month.
    expect(weeks[4]?.[0]).toBe('2026-02-28');
    expect(weeks[8]?.[0]).toBe('2026-03-31');
    expect(weeks[47]?.[1]).toBe('2027-01-31');
  });

  it('counts a time outside the period as its first or last moment', () => {
    const window = period('2026-03-01', '2026-04-01');

    expect(getUsageWeek(window, new Date('2026-02-27')).indexInMonth).toBe(0);
    expect(getUsageWeek(window, new Date('2026-05-01'))).toMatchObject({
      endsAt: window.end,
      indexInMonth: 3,
    });
  });

  it('never runs a week past a period that ends early', () => {
    expect(weeksOf(period('2026-03-01', '2026-03-11'))).toEqual([
      ['2026-03-01', '2026-03-08'],
      ['2026-03-08', '2026-03-11'],
    ]);
  });
});

describe('getWeekCredits', () => {
  it.each([1, 3, 1_900, 4_901, 15_002, 70_003])(
    'splits %i into four near-equal weeks that add up to it',
    (monthly) => {
      const weeks = [0, 1, 2, 3].map((index) => getWeekCredits(monthly, index));

      expect(weeks.reduce((sum, credits) => sum + credits, 0)).toBe(monthly);
      expect(Math.max(...weeks) - Math.min(...weeks)).toBeLessThanOrEqual(1);
    },
  );
});

describe('the weekly marker', () => {
  const input = {
    monthlyCredits: 4_900,
    period: period('2026-03-01', '2026-04-01'),
    stripeSubscriptionId: 'sub_1',
  };

  it('reads back what the grant wrote, through JSON', () => {
    const grant = buildUsageWeekGrant(input, new Date('2026-03-09'));

    expect(grant.credits).toBe(1_225);
    expect(readUsageWeek(JSON.parse(JSON.stringify(grant.metadata)))).toEqual({
      ...input,
      weekEndsAt: new Date('2026-03-15'),
    });
  });

  it('ignores rows that granted a whole period or carry a broken marker', () => {
    const { metadata } = buildUsageWeekGrant(input, new Date('2026-03-09'));
    const marker = metadata.usageWeek as Record<string, unknown>;

    for (const row of [
      null,
      undefined,
      'text',
      {},
      { retainedGrants: [] },
      { usageWeek: null },
      { usageWeek: { ...marker, weekEndsAt: 'soon' } },
      { usageWeek: { ...marker, periodEndAt: undefined } },
      { usageWeek: { ...marker, monthlyCredits: 0 } },
      { usageWeek: { ...marker, periodMonths: '1' } },
      { usageWeek: { ...marker, stripeSubscriptionId: null } },
    ]) {
      expect(readUsageWeek(row)).toBeNull();
    }
  });

  it('gives every attempt at the same week one reference', () => {
    const first = buildUsageWeekGrant(input, new Date('2026-03-08T00:00:00Z'));
    const retry = buildUsageWeekGrant(input, new Date('2026-03-14T23:59:00Z'));
    const next = buildUsageWeekGrant(input, new Date('2026-03-15T00:00:00Z'));
    const reference = (grant: typeof first) =>
      usageWeekReferenceId('sub_1', grant.week.startsAt);

    expect(reference(retry)).toBe(reference(first));
    expect(reference(next)).not.toBe(reference(first));
  });
});
