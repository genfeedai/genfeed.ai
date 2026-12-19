import { describe, expect, it } from 'vitest';
import {
  formatThreadAge,
  formatThreadTime,
  groupThreadsByRecency,
} from './group-by-recency';

const NOW = new Date(2026, 10, 5, 15, 30);

function item(id: string, date: string | null) {
  return { date, id };
}

describe('groupThreadsByRecency', () => {
  it('splits items into today, the previous 7 days and earlier, in order', () => {
    const groups = groupThreadsByRecency(
      [
        item('a', new Date(2026, 10, 5, 9, 0).toISOString()),
        item('b', new Date(2026, 10, 4, 23, 0).toISOString()),
        item('c', new Date(2026, 10, 1, 9, 0).toISOString()),
        item('f', new Date(2026, 9, 29, 0, 0).toISOString()),
        item('g', new Date(2026, 9, 28, 23, 59).toISOString()),
        item('d', new Date(2026, 9, 1, 9, 0).toISOString()),
        item('e', null),
      ],
      (entry) => entry.date,
      NOW,
    );

    expect(
      groups.map((bucket) => [bucket.group, bucket.items.map((i) => i.id)]),
    ).toEqual([
      ['today', ['a']],
      ['last7Days', ['b', 'c', 'f']],
      ['earlier', ['g', 'd', 'e']],
    ]);
  });

  it('leaves out groups with nothing in them', () => {
    const groups = groupThreadsByRecency(
      [item('a', new Date(2026, 8, 1).toISOString())],
      (entry) => entry.date,
      NOW,
    );

    expect(groups.map((bucket) => bucket.group)).toEqual(['earlier']);
  });
});

describe('formatThreadTime', () => {
  it('shows the time for today and the day for older dates', () => {
    expect(formatThreadTime(new Date(2026, 10, 5, 9, 5), 'en-US', NOW)).toBe(
      '09:05 AM',
    );
    expect(formatThreadTime(new Date(2026, 9, 21, 9, 5), 'en-US', NOW)).toBe(
      'Oct 21',
    );
    expect(formatThreadTime(null, 'en-US', NOW)).toBe('');
  });
});

describe('formatThreadAge', () => {
  const now = new Date(2026, 10, 5, 14, 30);

  it('shows how long ago for today, in minutes and then hours', () => {
    const age = (hours: number, minutes: number) =>
      formatThreadAge(new Date(2026, 10, 5, hours, minutes), 'en-US', now);

    expect(age(14, 30)).toBe('1m');
    expect(age(14, 5)).toBe('25m');
    expect(age(13, 31)).toBe('59m');
    expect(age(13, 30)).toBe('1h');
    expect(age(0, 0)).toBe('14h');
  });

  it('shows the day for older dates, and nothing without a usable date', () => {
    expect(formatThreadAge(new Date(2026, 10, 4, 23, 59), 'en-US', now)).toBe(
      'Nov 4',
    );
    expect(formatThreadAge(null, 'en-US', now)).toBe('');
    expect(formatThreadAge('not a date', 'en-US', now)).toBe('');
  });

  it('follows the reader language', () => {
    const value = new Date(2026, 10, 5, 14, 5);
    expect(formatThreadAge(value, 'fr', now)).toBe('25min');
    expect(formatThreadAge(value, 'de', now)).toBe('25 Min.');
  });
});
