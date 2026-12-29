const CREDITS_PER_DOLLAR = 100;

/** Share of a spending limit already used, from 0 to 100; 0 without a limit. */
export function getLimitPercentUsed(used: number, limit: number): number {
  return limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
}

export function formatCreditsAsDollars(credits: number): string {
  const dollars = credits / CREDITS_PER_DOLLAR;
  return `$${Number.isInteger(dollars) ? dollars : dollars.toFixed(2)}`;
}

const DAILY_SPEND_CHOICES = [1, 5, 10, 25, 50].map(
  (dollars) => dollars * CREDITS_PER_DOLLAR,
);

function withCurrent(choices: readonly number[], current: number): number[] {
  return [...new Set([...choices, current])].sort(
    (left, right) => left - right,
  );
}

/** Daily amounts to pick from, keeping a saved one that is not a preset. */
export function dailySpendChoices(daily: number): number[] {
  return withCurrent(DAILY_SPEND_CHOICES, daily);
}

/**
 * Weekly amounts to pick from: one to seven days of the daily amount, since a
 * week can never cost more than that. Without a daily amount, the presets.
 */
export function weeklySpendChoices(daily: number, weekly: number): number[] {
  return withCurrent(
    daily > 0
      ? Array.from({ length: 7 }, (_, day) => (day + 1) * daily)
      : DAILY_SPEND_CHOICES.map((credits) => credits * 7),
    weekly,
  );
}
