import {
  formatApiDate,
  formatOptionalApiDate,
  formatUtcChipDate,
  getDateRangeKeys,
  getDateRangeWithDefaults,
  getDefaultDateRange,
  getMonthToDateUtc,
  getPreviousMonthUtc,
  getTrailingUtcDays,
} from '@helpers/utils/date-range.util';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

describe('date-range.util', () => {
  beforeEach(() => {
    // Use a fixed date for testing
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('getDefaultDateRange', () => {
    it('should return startDate as 7 days ago from yesterday', () => {
      const { startDate } = getDefaultDateRange();

      // Today is June 15, yesterday is June 14
      // 7 days ago from yesterday (June 14 - 6 days) = June 8
      expect(startDate).toBe('2024-06-08');
    });

    it('should return endDate as yesterday', () => {
      const { endDate } = getDefaultDateRange();

      // Today is June 15, yesterday is June 14
      expect(endDate).toBe('2024-06-14');
    });

    it('should return dates in yyyy-MM-dd format', () => {
      const { startDate, endDate } = getDefaultDateRange();

      expect(startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('should have 7 day span', () => {
      const { startDate, endDate } = getDefaultDateRange();

      const start = new Date(startDate);
      const end = new Date(endDate);
      const diffDays = Math.round(
        (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24),
      );

      expect(diffDays).toBe(6); // 6 days difference = 7 day range (inclusive)
    });
  });

  describe('formatApiDate', () => {
    it('should format string dates for API query params', () => {
      expect(formatApiDate('2024-01-15T10:30:00Z')).toBe('2024-01-15');
    });

    it('should format Date objects for API query params', () => {
      expect(formatApiDate(new Date('2024-02-20T15:45:00Z'))).toBe(
        '2024-02-20',
      );
    });

    it('keeps the UTC calendar day for midnight instants', () => {
      expect(formatApiDate(new Date('2026-08-10T00:00:00.000Z'))).toBe(
        '2026-08-10',
      );
    });
  });

  describe('formatUtcChipDate', () => {
    it('prints the UTC calendar day for midnight instants', () => {
      const start = new Date('2026-08-10T00:00:00.000Z');
      const end = new Date('2026-08-16T00:00:00.000Z');

      expect(formatUtcChipDate(start, false)).toBe('Aug 10');
      expect(formatUtcChipDate(end, true)).toBe('Aug 16, 2026');
    });
  });

  describe('formatOptionalApiDate', () => {
    it('should return null for empty dates', () => {
      expect(formatOptionalApiDate(null)).toBeNull();
      expect(formatOptionalApiDate(undefined)).toBeNull();
    });

    it('should format provided dates', () => {
      expect(formatOptionalApiDate(new Date('2024-03-10'))).toBe('2024-03-10');
    });
  });

  describe('getDateRangeKeys', () => {
    it('should return formatted keys for present dates', () => {
      expect(
        getDateRangeKeys({
          endDate: new Date('2024-01-07'),
          startDate: new Date('2024-01-01'),
        }),
      ).toEqual({
        endDateKey: '2024-01-07',
        startDateKey: '2024-01-01',
      });
    });

    it('should return null keys for missing dates', () => {
      expect(getDateRangeKeys({ endDate: null, startDate: null })).toEqual({
        endDateKey: null,
        startDateKey: null,
      });
    });
  });

  describe('getDateRangeWithDefaults', () => {
    it('should use defaults when no dates provided', () => {
      const result = getDateRangeWithDefaults();
      const defaults = getDefaultDateRange();

      expect(result.startDate).toBe(defaults.startDate);
      expect(result.endDate).toBe(defaults.endDate);
    });

    it('should use provided startDate string', () => {
      const result = getDateRangeWithDefaults('2024-01-01');

      expect(result.startDate).toBe('2024-01-01');
    });

    it('should use provided endDate string', () => {
      const result = getDateRangeWithDefaults(undefined, '2024-12-31');

      expect(result.endDate).toBe('2024-12-31');
    });

    it('should use both provided dates', () => {
      const result = getDateRangeWithDefaults('2024-01-01', '2024-01-31');

      expect(result.startDate).toBe('2024-01-01');
      expect(result.endDate).toBe('2024-01-31');
    });

    it('should handle Date objects for startDate', () => {
      const result = getDateRangeWithDefaults(new Date('2024-03-15'));

      expect(result.startDate).toBe('2024-03-15');
    });

    it('should handle Date objects for endDate', () => {
      const result = getDateRangeWithDefaults(
        undefined,
        new Date('2024-03-20'),
      );

      expect(result.endDate).toBe('2024-03-20');
    });

    it('should format dates to yyyy-MM-dd', () => {
      const result = getDateRangeWithDefaults(
        new Date('2024-05-05T10:30:00Z'),
        new Date('2024-05-10T15:45:00Z'),
      );

      expect(result.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(result.endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('should use default startDate when only endDate provided', () => {
      const defaults = getDefaultDateRange();
      const result = getDateRangeWithDefaults(undefined, '2024-12-31');

      expect(result.startDate).toBe(defaults.startDate);
      expect(result.endDate).toBe('2024-12-31');
    });

    it('should use default endDate when only startDate provided', () => {
      const defaults = getDefaultDateRange();
      const result = getDateRangeWithDefaults('2024-01-01');

      expect(result.startDate).toBe('2024-01-01');
      expect(result.endDate).toBe(defaults.endDate);
    });
  });

  describe('after a daylight-saving change west of UTC', () => {
    const originalTimeZone = process.env.TZ;

    beforeAll(() => {
      process.env.TZ = 'America/New_York';
    });

    afterAll(() => {
      process.env.TZ = originalTimeZone;
    });

    it('counts the default week in UTC days', () => {
      vi.setSystemTime(new Date('2026-11-06T00:06:00Z'));

      expect(getDefaultDateRange()).toEqual({
        endDate: '2026-11-05',
        startDate: '2026-10-30',
      });
    });

    it('returns trailing days at UTC midnight', () => {
      const range = getTrailingUtcDays(30, new Date('2026-11-06T00:06:00Z'));

      expect(range.startDate.toISOString()).toBe('2026-10-07T00:00:00.000Z');
      expect(range.endDate.toISOString()).toBe('2026-11-05T00:00:00.000Z');
    });

    it('ends today for a report that shows the partial day', () => {
      const range = getTrailingUtcDays(7, new Date('2026-11-06T00:06:00Z'), {
        includeToday: true,
      });

      expect(range.startDate.toISOString()).toBe('2026-10-31T00:00:00.000Z');
      expect(range.endDate.toISOString()).toBe('2026-11-06T00:00:00.000Z');
    });

    it('runs the month to date up to yesterday', () => {
      const range = getMonthToDateUtc(new Date('2026-11-18T09:00:00Z'));

      expect(range?.startDate.toISOString()).toBe('2026-11-01T00:00:00.000Z');
      expect(range?.endDate.toISOString()).toBe('2026-11-17T00:00:00.000Z');
    });

    it('has no month to date on the first of the month, until today counts', () => {
      const now = new Date('2026-12-01T09:00:00Z');

      expect(getMonthToDateUtc(now)).toBeNull();
      expect(
        getMonthToDateUtc(now, { includeToday: true })?.endDate.toISOString(),
      ).toBe('2026-12-01T00:00:00.000Z');
    });

    it('covers the whole previous month, across a year change', () => {
      const range = getPreviousMonthUtc(new Date('2027-01-09T09:00:00Z'));

      expect(range.startDate.toISOString()).toBe('2026-12-01T00:00:00.000Z');
      expect(range.endDate.toISOString()).toBe('2026-12-31T00:00:00.000Z');
    });
  });
});
