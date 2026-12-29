import { addUtcMonths } from '@api/collections/credits/services/credit-cycle-window.util';

const WEEKS_PER_MONTH = 4;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Ledger reference of the resets that start a new week without a payment. */
export const USAGE_WEEK_REFERENCE_TYPE = 'subscription-usage-week';

/** The key a weekly grant writes on its RESET ledger row. */
const USAGE_WEEK_METADATA_KEY = 'usageWeek';

/** The paid period whose usage is granted one week at a time. */
export interface UsagePeriodWindow {
  end: Date;
  /** Months in the period: 1 for a monthly plan, 12 for a yearly one. */
  months: number;
  start: Date;
}

export interface UsageWeek {
  endsAt: Date;
  /** 0 to 3. The fourth week runs to the end of the month. */
  indexInMonth: number;
  startsAt: Date;
}

/**
 * What a weekly grant remembers about its period, so the following weeks are
 * granted from the ledger alone: a price edited in Stripe mid-period cannot
 * change usage the customer already paid for.
 */
export interface UsageWeekMarker {
  monthlyCredits: number;
  period: UsagePeriodWindow;
  stripeSubscriptionId: string;
  weekEndsAt: Date;
}

export interface UsageGrant {
  credits: number;
  metadata: Record<string, unknown>;
}

/**
 * The week of the paid period that `now` falls in. Weeks start on the day the
 * period started. Each month has four: three of seven days and a last one that
 * runs to the month's end (7 to 10 days). A time outside the period counts as
 * its first or last moment, so a payment confirmed late still gets a week.
 */
export function getUsageWeek(period: UsagePeriodWindow, now: Date): UsageWeek {
  const periodStart = period.start.getTime();
  const periodEnd = period.end.getTime();
  const at = Math.min(Math.max(now.getTime(), periodStart), periodEnd - 1);

  let month = 0;
  while (
    month + 1 < period.months &&
    addUtcMonths(period.start, month + 1).getTime() <= at
  ) {
    month += 1;
  }
  const monthStart = addUtcMonths(period.start, month).getTime();
  const isLastMonth = month === period.months - 1;
  const monthEnd = isLastMonth
    ? periodEnd
    : Math.min(addUtcMonths(period.start, month + 1).getTime(), periodEnd);

  const indexInMonth = Math.min(
    WEEKS_PER_MONTH - 1,
    Math.floor((at - monthStart) / WEEK_MS),
  );
  const startsAt = monthStart + indexInMonth * WEEK_MS;
  const endsAt =
    indexInMonth === WEEKS_PER_MONTH - 1
      ? monthEnd
      : Math.min(startsAt + WEEK_MS, monthEnd);

  return {
    endsAt: new Date(endsAt),
    indexInMonth,
    startsAt: new Date(startsAt),
  };
}

/** A quarter of the month in whole credits; the four always add up to it. */
export function getWeekCredits(
  monthlyCredits: number,
  indexInMonth: number,
): number {
  const grantedBy = (weeks: number) =>
    Math.floor((monthlyCredits * weeks) / WEEKS_PER_MONTH);
  return grantedBy(indexInMonth + 1) - grantedBy(indexInMonth);
}

/** One reset per subscription and week start, whoever retries it. */
export function usageWeekReferenceId(
  stripeSubscriptionId: string,
  weekStartsAt: Date,
): string {
  return `${stripeSubscriptionId}:${weekStartsAt.toISOString()}`;
}

/** The grant for the week `now` falls in, marked so the next week can follow. */
export function buildUsageWeekGrant(
  input: Omit<UsageWeekMarker, 'weekEndsAt'>,
  now: Date,
): UsageGrant & { week: UsageWeek } {
  const week = getUsageWeek(input.period, now);
  return {
    credits: getWeekCredits(input.monthlyCredits, week.indexInMonth),
    metadata: {
      [USAGE_WEEK_METADATA_KEY]: {
        monthlyCredits: input.monthlyCredits,
        periodEndAt: input.period.end.toISOString(),
        periodMonths: input.period.months,
        periodStartAt: input.period.start.toISOString(),
        stripeSubscriptionId: input.stripeSubscriptionId,
        weekEndsAt: week.endsAt.toISOString(),
      },
    },
    week,
  };
}

function readDate(value: unknown): Date | null {
  if (typeof value !== 'string') {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** The weekly marker on a RESET row, or null when it granted a whole period. */
export function readUsageWeek(metadata: unknown): UsageWeekMarker | null {
  if (!metadata || typeof metadata !== 'object') {
    return null;
  }
  const stored = (metadata as Record<string, unknown>)[USAGE_WEEK_METADATA_KEY];
  if (!stored || typeof stored !== 'object') {
    return null;
  }
  const marker = stored as Record<string, unknown>;
  const end = readDate(marker.periodEndAt);
  const start = readDate(marker.periodStartAt);
  const weekEndsAt = readDate(marker.weekEndsAt);
  if (
    !end ||
    !start ||
    !weekEndsAt ||
    !isPositiveNumber(marker.monthlyCredits) ||
    !isPositiveNumber(marker.periodMonths) ||
    typeof marker.stripeSubscriptionId !== 'string'
  ) {
    return null;
  }
  return {
    monthlyCredits: marker.monthlyCredits,
    period: { end, months: marker.periodMonths, start },
    stripeSubscriptionId: marker.stripeSubscriptionId,
    weekEndsAt,
  };
}
