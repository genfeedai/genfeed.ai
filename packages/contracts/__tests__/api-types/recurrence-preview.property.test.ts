import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { PostFrequency } from '../../src';
import { previewRecurrenceOccurrences } from '../../src/api-types/contracts/recurrence-preview.contract';

/**
 * A recurrence keeps its local time of day when the zone changes its UTC
 * offset (#11699). Where a daylight saving gap skips that time, the occurrence
 * runs at the first minute after the gap (#11722), which is on the next date when
 * the gap ends at midnight (#13845). The properties hold for every
 * IANA zone the runtime knows and for every frequency, so a zone or a date
 * nobody listed is still covered.
 */

const ZONES = Intl.supportedValuesOf('timeZone');
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const FIRST_MINUTE = Date.UTC(2020, 0, 1) / MINUTE;
const LAST_MINUTE = Date.UTC(2035, 0, 1) / MINUTE;

const FIXED = { numRuns: 300, seed: 11699 };
const RANDOM = { numRuns: 300 };

const formatters = new Map<string, Intl.DateTimeFormat>();

interface Wall {
  date: string;
  time: string;
}

function wallClock(instantMs: number, zone: string): Wall {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
      minute: '2-digit',
      month: '2-digit',
      second: '2-digit',
      timeZone: zone,
      year: 'numeric',
    });
    formatters.set(zone, formatter);
  }
  const parts = new Map(
    formatter.formatToParts(new Date(instantMs)).map((p) => [p.type, p.value]),
  );

  return {
    date: `${parts.get('year')}-${parts.get('month')}-${parts.get('day')}`,
    time: `${parts.get('hour')}:${parts.get('minute')}:${parts.get('second')}`,
  };
}

const daysBetween = (from: string, to: string) =>
  Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY,
  );

const dayBefore = (date: string) =>
  new Date(Date.parse(`${date}T00:00:00Z`) - DAY).toISOString().slice(0, 10);

/**
 * The local date an occurrence at `instant` was meant for: the date whose first
 * minute reading at or after `time` is `instant`. That is its own date, or the
 * day before when a gap runs up to midnight (23:00 to 00:00 in Greenland) and
 * the first minute after it is already on the next date. `null` when `instant`
 * is not that first minute of any date, so it is a wrong run.
 */
function intendedDate(
  instant: number,
  time: string,
  zone: string,
): string | null {
  const wall = wallClock(instant, zone);
  const before = wallClock(instant - MINUTE, zone);
  const date = wall.time >= time ? wall.date : dayBefore(wall.date);

  return `${before.date}T${before.time}` < `${date}T${time}` ? date : null;
}

const zoneArbitrary = fc.constantFrom(...ZONES);
const startArbitrary = fc
  .integer({ max: LAST_MINUTE, min: FIRST_MINUTE })
  .map((minutes) => new Date(minutes * MINUTE).toISOString());

const recurrenceArbitrary = fc.oneof(
  fc.record({
    frequency: fc.constant(PostFrequency.DAILY),
    interval: fc.integer({ max: 5, min: 1 }),
    maxRepeats: fc.integer({ max: 40, min: 1 }),
  }),
  fc.record({
    frequency: fc.constant(PostFrequency.WEEKLY),
    interval: fc.integer({ max: 3, min: 1 }),
    maxRepeats: fc.integer({ max: 40, min: 1 }),
    weekdays: fc.uniqueArray(fc.integer({ max: 6, min: 0 }), {
      maxLength: 7,
      minLength: 1,
    }),
  }),
  fc.record({
    frequency: fc.constant(PostFrequency.MONTHLY),
    interval: fc.integer({ max: 3, min: 1 }),
    maxRepeats: fc.integer({ max: 24, min: 1 }),
  }),
  fc.record({
    frequency: fc.constant(PostFrequency.YEARLY),
    interval: fc.integer({ max: 2, min: 1 }),
    maxRepeats: fc.integer({ max: 6, min: 1 }),
  }),
);

describe.each([
  ['a fixed seed', FIXED],
  ['a random seed', RANDOM],
])('recurrence preview across time zones (%s)', (_name, params) => {
  test('every occurrence is the first minute at or after the local time of day on the date it was meant for, and moves forward', () => {
    fc.assert(
      fc.property(
        startArbitrary,
        zoneArbitrary,
        recurrenceArbitrary,
        (startAt, timezone, recurrence) => {
          const result = previewRecurrenceOccurrences({
            recurrence,
            startAt,
            timezone,
          });

          const label = `${timezone} ${startAt} ${JSON.stringify(recurrence)}`;
          expect(result.success, label).toBe(true);
          if (!result.success) return;

          const startTime = wallClock(Date.parse(startAt), timezone).time;
          // No end date and a cap below the preview limit: the series is
          // exactly as long as its cap, so an empty or short result is a bug.
          expect(result.occurrences.length, label).toBe(recurrence.maxRepeats);
          let previous = Date.parse(startAt);
          for (const occurrence of result.occurrences) {
            const instant = Date.parse(occurrence);
            expect(instant, label).toBeGreaterThan(previous);
            expect(
              intendedDate(instant, startTime, timezone),
              `${label} at ${occurrence}`,
            ).not.toBeNull();
            previous = instant;
          }
        },
      ),
      params,
    );
  });

  test('a daily recurrence lands on every interval-th calendar day of the zone', () => {
    fc.assert(
      fc.property(
        startArbitrary,
        zoneArbitrary,
        fc.integer({ max: 5, min: 1 }),
        (startAt, timezone, interval) => {
          const result = previewRecurrenceOccurrences({
            limit: 30,
            recurrence: {
              frequency: PostFrequency.DAILY,
              interval,
              maxRepeats: 30,
            },
            startAt,
            timezone,
          });
          fc.pre(result.success);
          if (!result.success) return;

          const start = wallClock(Date.parse(startAt), timezone);
          expect(result.occurrences.length, `${timezone} ${startAt}`).toBe(30);
          result.occurrences.forEach((occurrence, index) => {
            const label = `${timezone} ${startAt} occurrence ${index + 1}`;
            const date = intendedDate(
              Date.parse(occurrence),
              start.time,
              timezone,
            );
            expect(date, label).not.toBeNull();
            if (date === null) return;
            expect(daysBetween(start.date, date), label).toBe(
              (index + 1) * interval,
            );
          });
        },
      ),
      params,
    );
  });

  test('a series continued one occurrence at a time runs at the same instants as the whole preview', () => {
    fc.assert(
      fc.property(
        startArbitrary,
        zoneArbitrary,
        recurrenceArbitrary,
        (startAt, timezone, recurrence) => {
          const whole = previewRecurrenceOccurrences({
            recurrence,
            startAt,
            timezone,
          });
          const label = `${timezone} ${startAt} ${JSON.stringify(recurrence)}`;
          expect(whole.success, label).toBe(true);
          if (!whole.success) return;

          // Each release of a series is scheduled from the one before it.
          const stepped: string[] = [];
          for (let count = 0; count < recurrence.maxRepeats; count += 1) {
            const step = previewRecurrenceOccurrences({
              anchorAt: startAt,
              limit: 1,
              recurrence,
              repeatCount: count,
              startAt: stepped.at(-1) ?? startAt,
              timezone,
            });
            if (step.success) stepped.push(...step.occurrences);
          }

          expect(stepped, label).toEqual(whole.occurrences);
        },
      ),
      params,
    );
  });

  test('a daily series that crosses a skipped local time keeps its own time on the days after', () => {
    fc.assert(
      fc.property(
        startArbitrary,
        zoneArbitrary,
        fc.integer({ max: 5, min: 1 }),
        (startAt, timezone, interval) => {
          const result = previewRecurrenceOccurrences({
            limit: 60,
            recurrence: {
              frequency: PostFrequency.DAILY,
              interval,
              maxRepeats: 60,
            },
            startAt,
            timezone,
          });

          const label = `${timezone} ${startAt} every ${interval} days`;
          expect(result.success, label).toBe(true);
          if (!result.success) return;

          const startTime = wallClock(Date.parse(startAt), timezone).time;
          const exact = result.occurrences.filter(
            (occurrence) =>
              wallClock(Date.parse(occurrence), timezone).time === startTime,
          );
          // At most the occurrences that sat in a gap read differently, and
          // every other one is back on the series' own time.
          expect(
            result.occurrences.length - exact.length,
            label,
          ).toBeLessThanOrEqual(2);
        },
      ),
      params,
    );
  });
});

describe('stepping by 24 hours instead of by calendar day (replay)', () => {
  test('drifts off the local time of day across a daylight saving change', () => {
    const outcome = fc.check(
      fc.property(
        startArbitrary,
        zoneArbitrary,
        fc.integer({ max: 5, min: 1 }),
        (startAt, timezone, interval) => {
          const startTime = wallClock(Date.parse(startAt), timezone).time;
          const shifted = wallClock(
            Date.parse(startAt) + 200 * interval * DAY,
            timezone,
          ).time;

          return shifted === startTime;
        },
      ),
      { numRuns: 2000, seed: 11699 },
    );

    expect(outcome.failed).toBe(true);
  });
});
