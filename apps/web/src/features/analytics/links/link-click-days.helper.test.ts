import { describe, expect, it } from 'vitest';
import { fillLinkClickDays } from './link-click-days.helper';

const clicks = (date: string, count: number) => ({
  clicks: count,
  date,
  uniqueClicks: count,
});

describe('fillLinkClickDays', () => {
  it('adds the quiet days of the period, across a month end', () => {
    expect(
      fillLinkClickDays([clicks('2026-02-28', 4)], '2026-02-27', '2026-03-01'),
    ).toEqual([
      clicks('2026-02-27', 0),
      clicks('2026-02-28', 4),
      clicks('2026-03-01', 0),
    ]);
  });

  it('runs from the first to the last day with clicks for all time', () => {
    expect(
      fillLinkClickDays(
        [clicks('2026-12-01', 1), clicks('2026-12-03', 2)],
        null,
        null,
      ).map((day) => day.clicks),
    ).toEqual([1, 0, 2]);
  });

  it('stays empty when there is no period and no click', () => {
    expect(fillLinkClickDays([], null, null)).toEqual([]);
  });
});
