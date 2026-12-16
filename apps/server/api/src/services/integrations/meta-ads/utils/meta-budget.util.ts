/**
 * Meta budgets are whole numbers in the account currency's smallest unit. Its
 * currency table gives these currencies an offset of 1 and all others 100.
 * https://developers.facebook.com/docs/marketing-api/currencies
 */
const META_WHOLE_UNIT_CURRENCIES: ReadonlySet<string> = new Set([
  'CLP',
  'COP',
  'CRC',
  'HUF',
  'IDR',
  'ISK',
  'JPY',
  'KRW',
  'PYG',
  'TWD',
  'VND',
]);

export function getMetaBudgetOffset(currency: string): number {
  return META_WHOLE_UNIT_CURRENCIES.has(currency) ? 1 : 100;
}

export function hasMetaBudget(params: {
  dailyBudget?: number;
  lifetimeBudget?: number;
}): boolean {
  return (
    params.dailyBudget !== undefined || params.lifetimeBudget !== undefined
  );
}

export function buildMetaBudget(
  params: { dailyBudget?: number; lifetimeBudget?: number },
  offset: number,
): { daily_budget?: number; lifetime_budget?: number } {
  return {
    ...(params.dailyBudget !== undefined && {
      daily_budget: Math.round(params.dailyBudget * offset),
    }),
    ...(params.lifetimeBudget !== undefined && {
      lifetime_budget: Math.round(params.lifetimeBudget * offset),
    }),
  };
}

export function readMetaBudget(
  value: string | undefined,
  offset: number,
): number | undefined {
  return value ? Number(value) / offset : undefined;
}
