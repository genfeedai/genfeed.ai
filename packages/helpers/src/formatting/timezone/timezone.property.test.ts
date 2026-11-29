import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  fromDateTimeLocalInput,
  toDateTimeLocalInput,
} from './timezone.helper';

/**
 * A scheduled time is the same instant in every time zone (#11699). The
 * properties hold for every IANA zone the runtime knows, so a zone with a
 * half-hour or 45-minute offset, or a daylight saving change of 30 minutes,
 * is covered without being named.
 */

const ZONES = Intl.supportedValuesOf('timeZone');
const MINUTE = 60_000;
/** 2000-01-01 to 2040-01-01, a span with every rule change still in force. */
const FIRST_MINUTE = Date.UTC(2000, 0, 1) / MINUTE;
const LAST_MINUTE = Date.UTC(2040, 0, 1) / MINUTE;

const zoneArbitrary = fc.constantFrom(...ZONES);
const instantArbitrary = fc
  .integer({ max: LAST_MINUTE, min: FIRST_MINUTE })
  .map((minutes) => new Date(minutes * MINUTE));

const FIXED = { numRuns: 500, seed: 11699 };
const RANDOM = { numRuns: 500 };

const formatters = new Map<string, Intl.DateTimeFormat>();

function wallClockMs(instantMs: number, zone: string): number {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
      minute: '2-digit',
      month: '2-digit',
      timeZone: zone,
      year: 'numeric',
    });
    formatters.set(zone, formatter);
  }
  const parts = new Map(
    formatter
      .formatToParts(new Date(instantMs))
      .map((part) => [part.type, Number.parseInt(part.value, 10)]),
  );
  return Date.UTC(
    parts.get('year') as number,
    (parts.get('month') as number) - 1,
    parts.get('day') as number,
    parts.get('hour') as number,
    parts.get('minute') as number,
  );
}

/**
 * Every instant that reads as the wall-clock time of `around` in `zone`: the
 * zone has at most one offset change within two days, so the candidates are
 * that wall-clock time minus each offset seen a day either side.
 */
function instantsReadingLikeIt(around: Date, zone: string): number[] {
  const wall = wallClockMs(around.getTime(), zone);
  const offsets = new Set(
    [-24 * 60 * MINUTE, 0, 24 * 60 * MINUTE].map((shift) => {
      const probe = around.getTime() + shift;
      return wallClockMs(probe, zone) - probe;
    }),
  );
  return [...offsets]
    .map((offset) => wall - offset)
    .filter((candidate) => wallClockMs(candidate, zone) === wall);
}

describe.each([
  ['a fixed seed', FIXED],
  ['a random seed', RANDOM],
])('a scheduled time across time zones (%s)', (_name, params) => {
  it('reads back as the instant that was stored, or its twin in a daylight saving overlap', () => {
    fc.assert(
      fc.property(instantArbitrary, zoneArbitrary, (instant, zone) => {
        const local = toDateTimeLocalInput(instant, zone);
        const stored = fromDateTimeLocalInput(local, zone);

        expect(stored, `${zone} ${local}`).not.toBeNull();
        const read = new Date(stored as string);
        // Whatever comes back renders as the same wall-clock time, so a person
        // who picked it sees the time they picked.
        expect(toDateTimeLocalInput(read, zone), `${zone} ${local}`).toBe(
          local,
        );
        // And it is an instant that really reads that way: the stored time and
        // the original differ only in an overlap, where both are correct.
        const twins = instantsReadingLikeIt(instant, zone);
        expect(twins, `${zone} ${local}`).toContain(read.getTime());
        expect(twins, `${zone} ${local}`).toContain(instant.getTime());
      }),
      params,
    );
  });

  it('is exact outside an overlap: one wall-clock time, one instant', () => {
    fc.assert(
      fc.property(instantArbitrary, zoneArbitrary, (instant, zone) => {
        const local = toDateTimeLocalInput(instant, zone);
        fc.pre(instantsReadingLikeIt(instant, zone).length === 1);

        expect(fromDateTimeLocalInput(local, zone), `${zone} ${local}`).toBe(
          instant.toISOString(),
        );
      }),
      params,
    );
  });
});

describe('the picker helper before its second pass (replay)', () => {
  /** `createDateFromTimezone` as it was: the offset read once, at the guess. */
  function singlePass(local: string, zone: string): number {
    const [date, time] = local.split('T');
    const [year, month, day] = date.split('-').map(Number);
    const [hour, minute] = time.split(':').map(Number);
    const wall = Date.UTC(year, month - 1, day, hour, minute);

    return wall - (wallClockMs(wall, zone) - wall);
  }

  it('stored the wrong time for a zone that changes its offset near the picked time', () => {
    const outcome = fc.check(
      fc.property(instantArbitrary, zoneArbitrary, (instant, zone) => {
        const local = toDateTimeLocalInput(instant, zone);

        return instantsReadingLikeIt(instant, zone).includes(
          singlePass(local, zone),
        );
      }),
      { numRuns: 2000, seed: 11699 },
    );

    expect(outcome.failed).toBe(true);
  });
});
