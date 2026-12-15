const DAYS_PER_WEEK = 7;

/**
 * A daily credit budget is the amount an agent may spend every day, so a weekly
 * or monthly limit nobody set allows that amount on each day of the period. An
 * explicit limit, including 0, always wins.
 */
export function resolveWeeklyCreditBudget(
  dailyCreditBudget: number | null | undefined,
  weeklyCreditBudget?: number | null,
): number {
  return weeklyCreditBudget ?? (dailyCreditBudget ?? 0) * DAYS_PER_WEEK;
}

export function getDaysInUtcMonth(date: Date): number {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();
}

export function resolveMonthlyCreditBudget(
  dailyCreditBudget: number | null | undefined,
  monthlyCreditBudget: number | null | undefined,
  date: Date,
): number {
  return (
    monthlyCreditBudget ?? (dailyCreditBudget ?? 0) * getDaysInUtcMonth(date)
  );
}
