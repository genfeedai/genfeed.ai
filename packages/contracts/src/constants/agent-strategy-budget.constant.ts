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
 * The daily pace of an agent's own runs: the even share of its week, so 7 a
 * week is 1 a day.
 */
export function resolveAgentPostsPerDay(postsPerWeek: number): number {
  return Math.ceil(postsPerWeek / DAYS_PER_WEEK);
}

/**
 * The most an agent may publish in a week. A ceiling saved for the weekly
 * cadence never blocks a larger daily video plan.
 */
export function resolveAgentPublishingCeiling(
  videosPerDay: number,
  savedCeiling: number | undefined,
): number | undefined {
  if (videosPerDay <= 0) return savedCeiling;
  return Math.max(videosPerDay * DAYS_PER_WEEK, savedCeiling ?? 0);
}

/**
 * What an agent may spend in a day and a week; null where nothing limits it.
 * Its day is also held to the organization's cap per agent. Without a daily
 * budget, a stored weekly budget of 0 was chosen by nobody and means no limit.
 */
export function resolveAgentSpendLimits(input: {
  dailyCreditBudget: number | null;
  organizationAgentDailyCap: number | null;
  weeklyCreditBudget: number | null;
}): { daily: number | null; weekly: number | null } {
  const { organizationAgentDailyCap: cap, weeklyCreditBudget } = input;
  const daily = input.dailyCreditBudget ?? 0;
  if (daily <= 0) return { daily: cap, weekly: weeklyCreditBudget || null };
  return {
    daily: cap === null ? daily : Math.min(daily, cap),
    weekly: resolveWeeklyCreditBudget(daily, weeklyCreditBudget),
  };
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
