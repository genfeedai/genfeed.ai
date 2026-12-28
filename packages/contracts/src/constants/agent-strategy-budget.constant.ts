const DAYS_PER_WEEK = 7;

/** Organization balance below which an agent pauses when it sets no threshold. */
export const DEFAULT_AGENT_MIN_CREDIT_THRESHOLD = 50;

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

/**
 * The most posts an agent makes in one day: the even share of its week, so 7 a
 * week is 1 a day. The server refuses any more.
 */
export function resolveAgentPostsPerDay(postsPerWeek: number): number {
  return Math.ceil(postsPerWeek / DAYS_PER_WEEK);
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
