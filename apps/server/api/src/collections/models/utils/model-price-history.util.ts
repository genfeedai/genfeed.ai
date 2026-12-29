import { projectModelBillablePricingProfile } from '@api/collections/models/utils/model-billable-pricing-profile.util';
import type {
  ModelPriceObservationPoint,
  ReviewedProviderRate,
} from '@genfeedai/contracts/interfaces';
import type { ModelProviderContract, Prisma } from '@genfeedai/prisma';

interface OfferModelSnapshot {
  cost: number;
  costPerUnit: number | null;
  endpoint: string;
  hasAudioToggle: boolean | null;
  hasResolutionOptions: boolean | null;
  id: string;
  isActive: boolean;
  isDeleted: boolean;
  isFree: boolean;
  key: string;
  minCost: number | null;
  pendingProviderContractVersion: string | null;
  pricingType: string | null;
  provider: string;
  providerContracts: ModelProviderContract[];
  providerCostUsd: number | null;
  providerInputSchema: Prisma.JsonValue;
  reviewedProviderContractVersion: string | null;
}

export interface OfferSourceSnapshot {
  executionModel: OfferModelSnapshot;
  id: string;
  isActive: boolean;
  priority: number;
}

interface RawPriceObservationRow {
  billingUnit: string | null;
  contractVersion: string | null;
  currency: string;
  endpoint: string;
  eventType: string;
  id: string;
  isPromotion: boolean;
  maxUnitPriceUsd: number | null;
  minUnitPriceUsd: number | null;
  observedAt: Date;
  promoDiscountPct: number | null;
  promoEndsAt: Date | null;
  provider: string;
  rates: unknown;
  sourceUrl: string | null;
}

function parseObservedRates(raw: unknown): ReviewedProviderRate[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is ReviewedProviderRate =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as { unitPriceUsd?: unknown }).unitPriceUsd === 'number',
  );
}

export function normalizePriceObservationRow(
  row: RawPriceObservationRow,
): ModelPriceObservationPoint {
  return {
    billingUnit: row.billingUnit,
    contractVersion: row.contractVersion,
    currency: row.currency,
    endpoint: row.endpoint,
    eventType: row.eventType,
    id: row.id,
    isPromotion: row.isPromotion,
    maxUnitPriceUsd: row.maxUnitPriceUsd,
    minUnitPriceUsd: row.minUnitPriceUsd,
    observedAt: row.observedAt.toISOString(),
    promoDiscountPct: row.promoDiscountPct,
    promoEndsAt: row.promoEndsAt ? row.promoEndsAt.toISOString() : null,
    provider: row.provider,
    rates: parseObservedRates(row.rates),
    sourceUrl: row.sourceUrl,
  };
}

/**
 * Build chronological price history from recorded `ModelPriceObservation` rows.
 * Falls back to baseline points synthesized from each offer's reviewed contract
 * when no ledger rows exist yet so model detail charts render immediately.
 */
export function buildModelPriceHistory(
  sources: readonly OfferSourceSnapshot[],
  observations: readonly ModelPriceObservationPoint[],
): ModelPriceObservationPoint[] {
  if (observations.length > 0) {
    return [...observations].sort(
      (left, right) =>
        Date.parse(left.observedAt) - Date.parse(right.observedAt),
    );
  }

  const baseline: ModelPriceObservationPoint[] = [];
  for (const offer of sources) {
    const source = offer.executionModel;
    const profile = projectModelBillablePricingProfile(
      source,
      source.providerContracts,
    );
    const pricing = profile.reviewedPricing;
    if (!pricing?.rates.length) continue;
    const prices = pricing.rates.map((rate) => rate.unitPriceUsd);
    baseline.push({
      billingUnit: pricing.rates[0]?.unit ?? null,
      contractVersion: pricing.version ?? null,
      currency: pricing.currency,
      endpoint: source.endpoint,
      eventType: 'VERIFIED',
      id: `baseline-${source.id}`,
      isPromotion: false,
      maxUnitPriceUsd: Math.max(...prices),
      minUnitPriceUsd: Math.min(...prices),
      observedAt: pricing.verifiedAt,
      promoDiscountPct: null,
      promoEndsAt: null,
      provider: source.provider,
      rates: pricing.rates,
      sourceUrl: pricing.sourceUrl,
    });
  }
  return baseline.sort(
    (left, right) => Date.parse(left.observedAt) - Date.parse(right.observedAt),
  );
}
