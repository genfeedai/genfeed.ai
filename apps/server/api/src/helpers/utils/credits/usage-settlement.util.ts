import { replicateUsageBounds } from '@api/helpers/utils/credits/replicate-usage.util';
import type {
  ModelBillableCompletionInput,
  ModelBillableCompletionQuote,
  ModelBillableQuoteSnapshot,
} from '@genfeedai/contracts/interfaces';
import {
  quoteModelBillableCompletion,
  quoteModelBillablePricing,
} from '@genfeedai/pricing';
import { Prisma } from '@genfeedai/prisma';

/** Re-price successful units against the same reviewed tier and margin that
 * funded the hold. Missing receipts use the estimate for that output. Failed
 * outputs have no receipt and are never included in the successful count. */
export function settleReportedUsage(
  quote: ModelBillableQuoteSnapshot,
  completion: ModelBillableCompletionInput,
  reported: readonly (number | undefined)[],
): ModelBillableCompletionQuote & { absorbedCredits?: number } {
  const estimated = quoteModelBillableCompletion(quote, completion);
  if (
    estimated.status !== 'priced' ||
    !completion.completedOutputs ||
    !replicateUsageBounds(quote) ||
    reported.length !== completion.completedOutputs ||
    !reported.some((units) => units !== undefined)
  )
    return estimated;
  const seconds =
    quote.pricingProfile.reviewedPricing?.rates[0].unit === 'second';
  const fallback = seconds ? (quote.quantities.duration ?? 0) : 1;
  const total = reported
    .reduce((sum, units) => {
      const valid =
        units !== undefined &&
        Number.isFinite(units) &&
        units > 0 &&
        (seconds || Number.isSafeInteger(units));
      return sum.plus(valid ? units : fallback);
    }, new Prisma.Decimal(0))
    .toNumber();
  // One reviewed linear component. Sum before credit rounding. A partial
  // group can never spend the failed outputs' share of the authorization.
  const actual = quoteModelBillablePricing(
    quote.pricingProfile,
    {
      ...quote.quantities,
      modelKey: quote.modelKey,
      provider: quote.provider,
      requests: completion.successfulRequests,
      ...(seconds ? { duration: total, outputs: 1 } : { outputs: total }),
    },
    quote.marginMultiplier,
    quote.quotedAt,
    { kind: 'frozen' },
  );
  if (actual.status !== 'priced' || actual.snapshot.credits <= 0)
    return estimated;
  const absorbed = actual.snapshot.credits - estimated.credits;
  return {
    status: 'priced',
    credits: Math.min(estimated.credits, actual.snapshot.credits),
    billableProviderCostUsd: actual.snapshot.providerCostUsd,
    ...(absorbed > 0 ? { absorbedCredits: absorbed } : {}),
  };
}
