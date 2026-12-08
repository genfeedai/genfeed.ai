import type {
  ModelPriceObservationEventType,
  ReviewedProviderRate,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { toPrismaJson } from '@genfeedai/prisma';

export interface RecordPriceObservationInput {
  contractVersion?: string | null;
  currency?: string;
  endpoint: string;
  eventType: ModelPriceObservationEventType;
  isPromotion?: boolean;
  modelId: string;
  observedAt: Date;
  promoDiscountPct?: number | null;
  promoEndsAt?: Date | null;
  provider: string;
  rates: readonly ReviewedProviderRate[];
  sourceUrl?: string | null;
}

interface ObservationClient {
  modelPriceObservation?: {
    create(args: {
      data: Prisma.ModelPriceObservationUncheckedCreateInput;
    }): Promise<unknown>;
  };
}

/**
 * Compute discount percentage when observed rates drop below reviewed list
 * rates on matching selectors. Returns null when prices increased or stayed
 * equal.
 */
export function computePromotionDiscountPct(
  reviewedRates: readonly ReviewedProviderRate[],
  observedRates: readonly ReviewedProviderRate[],
): number | null {
  if (!reviewedRates.length || !observedRates.length) return null;
  const reviewedByKey = new Map(
    reviewedRates.map((rate) => [
      `${rate.component}:${rate.unit}:${JSON.stringify(rate.when)}`,
      rate.unitPriceUsd,
    ]),
  );
  const discounts: number[] = [];
  for (const rate of observedRates) {
    const base = reviewedByKey.get(
      `${rate.component}:${rate.unit}:${JSON.stringify(rate.when)}`,
    );
    if (base && base > 0 && rate.unitPriceUsd < base) {
      discounts.push(((base - rate.unitPriceUsd) / base) * 100);
    }
  }
  if (!discounts.length) return null;
  const average =
    discounts.reduce((sum, value) => sum + value, 0) / discounts.length;
  return Math.round(average * 10) / 10;
}

/**
 * Append one immutable price/promotion observation row when the Prisma client
 * exposes `modelPriceObservation` (unit tests with narrow mocks skip cleanly).
 */
export async function recordModelPriceObservation(
  prisma: ObservationClient,
  input: RecordPriceObservationInput,
): Promise<void> {
  if (!prisma.modelPriceObservation?.create) return;
  const prices = input.rates
    .map((rate) => rate.unitPriceUsd)
    .filter((value) => Number.isFinite(value) && value >= 0);
  const minUnitPriceUsd = prices.length ? Math.min(...prices) : null;
  const maxUnitPriceUsd = prices.length ? Math.max(...prices) : null;
  const billingUnit = input.rates[0]?.unit ?? null;

  // tenant-scope-ignore: provider price observations are platform catalog ledger rows, not tenant data
  await prisma.modelPriceObservation.create({
    data: {
      billingUnit,
      contractVersion: input.contractVersion ?? null,
      currency: input.currency ?? 'USD',
      endpoint: input.endpoint,
      eventType: input.eventType,
      isPromotion: input.isPromotion ?? false,
      maxUnitPriceUsd,
      minUnitPriceUsd,
      modelId: input.modelId,
      observedAt: input.observedAt,
      promoDiscountPct: input.promoDiscountPct ?? null,
      promoEndsAt: input.promoEndsAt ?? null,
      provider: input.provider,
      rates: toPrismaJson(input.rates),
      sourceUrl: input.sourceUrl ?? null,
    },
  });
}

/**
 * Record a changed-rate observation, classifying a >=15% drop from reviewed
 * list rates as a promotion event.
 */
export async function recordObservedPriceChange(
  prisma: ObservationClient,
  input: {
    contractVersion: string;
    endpoint: string;
    modelId: string;
    observedAt: Date;
    observedRates: readonly ReviewedProviderRate[];
    provider: string;
    reviewedRates: readonly ReviewedProviderRate[];
    sourceUrl?: string | null;
  },
): Promise<void> {
  const discountPct = computePromotionDiscountPct(
    input.reviewedRates,
    input.observedRates,
  );
  const isPromotion = discountPct !== null && discountPct >= 15;
  await recordModelPriceObservation(prisma, {
    contractVersion: input.contractVersion,
    endpoint: input.endpoint,
    eventType: isPromotion ? 'PROMO_DETECTED' : 'PRICE_CHANGED',
    isPromotion,
    modelId: input.modelId,
    observedAt: input.observedAt,
    promoDiscountPct: discountPct,
    provider: input.provider,
    rates: input.observedRates,
    sourceUrl: input.sourceUrl ?? null,
  });
}
