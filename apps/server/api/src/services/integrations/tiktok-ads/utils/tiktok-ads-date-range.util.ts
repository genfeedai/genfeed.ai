import type { TikTokDateRange } from '@api/services/integrations/tiktok-ads/interfaces/tiktok-ads.interface';

const DAY_MS = 24 * 60 * 60 * 1000;

function toDate(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/** Splits an inclusive range of days into ranges of at most `maxDays` days. */
export function splitDateRange(
  { endDate, startDate }: TikTokDateRange,
  maxDays: number,
): TikTokDateRange[] {
  const end = Date.parse(endDate);
  const ranges: TikTokDateRange[] = [];

  for (
    let start = Date.parse(startDate);
    start <= end;
    start += maxDays * DAY_MS
  ) {
    ranges.push({
      endDate: toDate(Math.min(start + (maxDays - 1) * DAY_MS, end)),
      startDate: toDate(start),
    });
  }

  return ranges;
}
