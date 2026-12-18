import type { LinkResults } from '@genfeedai/contracts/interfaces';

const DAY_MS = 24 * 60 * 60 * 1000;

type LinkClickDays = LinkResults['clicksByDate'];

/**
 * The API lists only days with clicks. A line drawn through those alone hides
 * the quiet days, so every day of the period gets a point. Without a period
 * (all time) the line runs from the first day with clicks to the last.
 */
export function fillLinkClickDays(
  days: LinkClickDays,
  startDate: string | null,
  endDate: string | null,
): LinkClickDays {
  const first = startDate ?? days[0]?.date;
  const last = endDate ?? days.at(-1)?.date;
  if (!first || !last) {
    return days;
  }

  const byDate = new Map(days.map((day) => [day.date, day]));
  const filled: LinkClickDays = [];
  for (let time = Date.parse(first); time <= Date.parse(last); time += DAY_MS) {
    const date = new Date(time).toISOString().slice(0, 10);
    filled.push(byDate.get(date) ?? { clicks: 0, date, uniqueClicks: 0 });
  }
  return filled;
}
