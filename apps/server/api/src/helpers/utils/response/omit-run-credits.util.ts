import { getBrandLimit } from '@libs/prisma/brand-limit.context';

/**
 * What a run, strategy, campaign or content run response says was spent or will
 * be. An API
 * key limited to some brands gets no credit or cost data (#9130).
 */
const RUN_CREDIT_FIELDS: ReadonlySet<string> = new Set([
  'accounting',
  'actualCredits',
  'costEstimate',
  'costPerVisit',
  'creditsCharged',
  'creditsSpent',
  'creditsUsed',
  'creditsUsedThisWeek',
  'creditsUsedToday',
  'dailyCreditsUsed',
  'estimatedCreditCost',
  'expectedSpendToDate',
  'generationCredits',
  'monthToDateCreditsUsed',
  'reserveTrendBudgetRemaining',
  'totalCredits',
]);

/** A copy of the value without those fields, at any depth. */
export function omitRunCredits<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(omitRunCredits) as T;
  }
  if (!value || typeof value !== 'object' || value instanceof Date) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !RUN_CREDIT_FIELDS.has(key))
      .map(([key, child]) => [key, omitRunCredits(child)]),
  ) as T;
}

/** The same, for work done under a brand limit; anything else is unchanged. */
export function omitLimitedRunCredits<T>(value: T): T {
  return getBrandLimit() ? omitRunCredits(value) : value;
}
