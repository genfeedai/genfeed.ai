import { describe, expect, test } from 'vitest';
import { PostFrequency } from '../../src';
import {
  previewRecurrenceOccurrences,
  recurrencePreviewInputSchema,
} from '../../src/api-types/contracts/recurrence-preview.contract';

describe('recurrence preview contract', () => {
  test('expands daily intervals and stops at the repeat cap', () => {
    const result = previewRecurrenceOccurrences({
      recurrence: {
        frequency: PostFrequency.DAILY,
        interval: 2,
        maxRepeats: 3,
      },
      startAt: '2026-01-01T14:00:00.000Z',
      timezone: 'America/New_York',
    });

    expect(result).toEqual({
      isExhausted: true,
      occurrences: [
        '2026-01-03T14:00:00.000Z',
        '2026-01-05T14:00:00.000Z',
        '2026-01-07T14:00:00.000Z',
      ],
      success: true,
    });
  });

  test('expands selected weekdays only in active weekly intervals', () => {
    const result = previewRecurrenceOccurrences({
      recurrence: {
        frequency: PostFrequency.WEEKLY,
        interval: 2,
        maxRepeats: 3,
        weekdays: [1, 3, 5],
      },
      startAt: '2026-08-03T07:00:00.000Z',
      timezone: 'Europe/Amsterdam',
    });

    expect(result).toEqual({
      isExhausted: true,
      occurrences: [
        '2026-08-05T07:00:00.000Z',
        '2026-08-07T07:00:00.000Z',
        '2026-08-17T07:00:00.000Z',
      ],
      success: true,
    });
  });

  test('preserves local wall-clock time across daylight-saving changes', () => {
    const result = previewRecurrenceOccurrences({
      recurrence: {
        frequency: PostFrequency.DAILY,
        interval: 1,
        maxRepeats: 3,
      },
      startAt: '2026-03-06T14:00:00.000Z',
      timezone: 'America/New_York',
    });

    expect(result).toEqual({
      isExhausted: true,
      occurrences: [
        '2026-03-07T14:00:00.000Z',
        '2026-03-08T13:00:00.000Z',
        '2026-03-09T13:00:00.000Z',
      ],
      success: true,
    });
  });

  test('stops at an inclusive end date', () => {
    const result = previewRecurrenceOccurrences({
      recurrence: {
        endDate: '2026-01-03T09:00:00.000Z',
        frequency: PostFrequency.DAILY,
        interval: 1,
      },
      startAt: '2026-01-01T09:00:00.000Z',
      timezone: 'UTC',
    });

    expect(result).toEqual({
      isExhausted: true,
      occurrences: ['2026-01-02T09:00:00.000Z', '2026-01-03T09:00:00.000Z'],
      success: true,
    });
  });

  test('returns no occurrences when a repeat cap is already exhausted', () => {
    const result = previewRecurrenceOccurrences({
      recurrence: {
        frequency: PostFrequency.MONTHLY,
        interval: 1,
        maxRepeats: 2,
      },
      repeatCount: 2,
      startAt: '2026-01-31T09:00:00.000Z',
      timezone: 'UTC',
    });

    expect(result).toEqual({
      isExhausted: true,
      occurrences: [],
      success: true,
    });
  });

  test('returns typed failures for invalid input and IANA timezones', () => {
    const invalidRule = previewRecurrenceOccurrences({
      recurrence: {
        frequency: PostFrequency.WEEKLY,
        interval: 1,
        maxRepeats: 2,
        weekdays: [],
      },
      startAt: '2026-01-01T09:00:00.000Z',
      timezone: 'UTC',
    });
    const invalidTimezone = previewRecurrenceOccurrences({
      recurrence: {
        frequency: PostFrequency.DAILY,
        interval: 1,
        maxRepeats: 2,
      },
      startAt: '2026-01-01T09:00:00.000Z',
      timezone: 'Mars/Olympus_Mons',
    });

    expect(invalidRule).toMatchObject({
      issues: [{ code: 'invalid_input', path: 'recurrence.weekdays' }],
      success: false,
    });
    expect(invalidTimezone).toEqual({
      issues: [
        {
          code: 'invalid_timezone',
          message: 'Invalid IANA timezone: Mars/Olympus_Mons',
          path: 'timezone',
        },
      ],
      success: false,
    });
  });

  test.each([
    {
      timezone: 'Pacific/Auckland',
      startAt: '2036-04-04T13:00:00.000Z',
      first: '2036-04-05T13:00:00.000Z',
    },
    {
      timezone: 'Australia/Lord_Howe',
      startAt: '2026-04-03T14:45:00.000Z',
      first: '2026-04-04T14:45:00.000Z',
    },
  ])(
    'uses the first occurrence of a repeated local time in $timezone',
    ({ timezone, startAt, first }) => {
      expect(
        previewRecurrenceOccurrences({
          startAt,
          timezone,
          recurrence: {
            frequency: PostFrequency.DAILY,
            interval: 1,
            maxRepeats: 1,
          },
        }),
      ).toMatchObject({ success: true, occurrences: [first] });
    },
  );

  test('runs an occurrence in a DST gap at the first minute after the gap', () => {
    // 02:30 in New York does not exist on 2026-03-08, when clocks go 02:00 to 03:00.
    const result = previewRecurrenceOccurrences({
      recurrence: {
        frequency: PostFrequency.DAILY,
        interval: 1,
        maxRepeats: 3,
      },
      startAt: '2026-03-07T07:30:00.000Z',
      timezone: 'America/New_York',
    });

    expect(result).toEqual({
      isExhausted: true,
      occurrences: [
        '2026-03-08T07:00:00.000Z',
        '2026-03-09T06:30:00.000Z',
        '2026-03-10T06:30:00.000Z',
      ],
      success: true,
    });
  });

  test('keeps the series on its own time when the previous occurrence was moved out of a gap', () => {
    const moved = {
      recurrence: {
        frequency: PostFrequency.DAILY,
        interval: 1,
        maxRepeats: 2,
      },
      startAt: '2026-03-08T07:00:00.000Z',
      timezone: 'America/New_York',
    } as const;

    expect(
      previewRecurrenceOccurrences({
        ...moved,
        anchorAt: '2026-03-07T07:30:00.000Z',
      }),
    ).toEqual({
      isExhausted: true,
      occurrences: ['2026-03-09T06:30:00.000Z', '2026-03-10T06:30:00.000Z'],
      success: true,
    });
    // Without the anchor the moved time would become the series' time.
    expect(previewRecurrenceOccurrences(moved)).toEqual({
      isExhausted: true,
      occurrences: ['2026-03-09T07:00:00.000Z', '2026-03-10T07:00:00.000Z'],
      success: true,
    });
  });

  describe('a gap that ends at midnight (#13845)', () => {
    // Greenland goes from 23:00 on 29 March 2025 straight to 00:00 on 30 March,
    // so a 23:00 run on the 29th happens at 00:00 on the 30th.
    const timezone = 'America/Godthab';
    const movedAt = '2025-03-30T01:00:00.000Z';

    test('runs the missing 23:00 at midnight and keeps every later run on its own day', () => {
      const result = previewRecurrenceOccurrences({
        recurrence: {
          frequency: PostFrequency.DAILY,
          interval: 4,
          maxRepeats: 30,
        },
        startAt: '2024-12-16T01:00:00.000Z',
        timezone,
      });

      expect(result.success).toBe(true);
      if (!result.success) return;
      expect(result.occurrences).toHaveLength(30);
      expect(result.occurrences.slice(24, 28)).toEqual([
        '2025-03-26T01:00:00.000Z', // 23:00 on the 25th
        movedAt, // 00:00 on the 30th, for 23:00 on the 29th
        '2025-04-03T00:00:00.000Z', // 23:00 on 2 April
        '2025-04-07T00:00:00.000Z', // 23:00 on 6 April
      ]);
    });

    test.each([
      {
        // Saturday the 29th, then Sunday the 30th: no run is skipped.
        expected: ['2025-03-31T00:00:00.000Z', '2025-04-01T00:00:00.000Z'],
        name: 'every day',
        recurrence: { frequency: PostFrequency.DAILY, interval: 1 },
      },
      {
        expected: ['2025-04-03T00:00:00.000Z', '2025-04-07T00:00:00.000Z'],
        name: 'every 4 days',
        recurrence: { frequency: PostFrequency.DAILY, interval: 4 },
      },
      {
        // The moved run belongs to the week of the 23rd, so the next active
        // week starts on 6 April.
        expected: ['2025-04-07T00:00:00.000Z', '2025-04-13T00:00:00.000Z'],
        name: 'every second week on Sunday and Saturday',
        recurrence: {
          frequency: PostFrequency.WEEKLY,
          interval: 2,
          weekdays: [0, 6],
        },
      },
      {
        expected: ['2025-04-30T00:00:00.000Z', '2025-05-30T00:00:00.000Z'],
        name: 'every month on the 29th',
        recurrence: { frequency: PostFrequency.MONTHLY, interval: 1 },
      },
      {
        expected: ['2026-03-30T00:00:00.000Z', '2027-03-30T00:00:00.000Z'],
        name: 'every year on 29 March',
        recurrence: { frequency: PostFrequency.YEARLY, interval: 1 },
      },
    ])(
      'continues from the moved run on the day it was meant for: $name',
      ({ expected, recurrence }) => {
        expect(
          previewRecurrenceOccurrences({
            anchorAt: '2024-12-16T01:00:00.000Z',
            recurrence: { ...recurrence, maxRepeats: 2 },
            startAt: movedAt,
            timezone,
          }),
        ).toEqual({ isExhausted: true, occurrences: expected, success: true });
      },
    );
  });

  test('caps previews without claiming the finite recurrence is exhausted', () => {
    const result = previewRecurrenceOccurrences({
      limit: 2,
      recurrence: {
        frequency: PostFrequency.DAILY,
        interval: 1,
        maxRepeats: 4,
      },
      startAt: '2026-01-01T09:00:00.000Z',
      timezone: 'UTC',
    });

    expect(result).toEqual({
      isExhausted: false,
      occurrences: ['2026-01-02T09:00:00.000Z', '2026-01-03T09:00:00.000Z'],
      success: true,
    });
  });

  test('does not validate occurrences beyond the requested preview limit', () => {
    const result = previewRecurrenceOccurrences({
      limit: 1,
      recurrence: {
        frequency: PostFrequency.DAILY,
        interval: 1,
        maxRepeats: 3,
      },
      startAt: '2026-03-06T07:30:00.000Z',
      timezone: 'America/New_York',
    });

    expect(result).toEqual({
      isExhausted: false,
      occurrences: ['2026-03-07T07:30:00.000Z'],
      success: true,
    });
  });

  test('applies schema defaults deterministically', () => {
    const parsed = recurrencePreviewInputSchema.parse({
      recurrence: {
        frequency: PostFrequency.YEARLY,
        interval: 1,
        maxRepeats: 1,
      },
      startAt: '2026-01-01T09:00:00.000Z',
      timezone: 'UTC',
    });

    expect(parsed.limit).toBe(100);
    expect(parsed.repeatCount).toBe(0);
  });
});
