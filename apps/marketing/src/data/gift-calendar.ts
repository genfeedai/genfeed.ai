const HALF_DAY_MS = 43_200_000;
const SEASON_MS = 330 * 86_400_000;

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * The next date of an event, plus the others of the same season: Mother's Day
 * falls on different days in different countries. Next year's date waits until
 * this year's is over. A date counts until it has ended in every time zone.
 */
export function upcomingDates(dates: string[], now: number): string[] {
  const today = day(now - HALF_DAY_MS);
  const ahead = [...new Set(dates)].filter((date) => date >= today).sort();
  if (!ahead[0]) return [];
  const limit = day(Date.parse(ahead[0]) + SEASON_MS);
  return ahead.filter((date) => date < limit);
}

/**
 * Events in the order a visitor needs them: the dated ones still to come,
 * soonest first, then everything else. Events without a date come before
 * events whose known dates have passed; otherwise the given order stands.
 */
export function orderByDate<T extends { dates: string[] }>(
  events: T[],
  now: number,
): { upcoming: T[]; others: T[] } {
  const next = (event: T) => upcomingDates(event.dates, now)[0] ?? '';
  return {
    upcoming: events
      .filter((event) => next(event))
      .sort((a, b) => next(a).localeCompare(next(b))),
    others: [
      ...events.filter((event) => !event.dates.length),
      ...events.filter((event) => event.dates.length && !next(event)),
    ],
  };
}
