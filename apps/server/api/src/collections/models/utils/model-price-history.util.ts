import { projectModelBillablePricingProfile } from '@api/collections/models/utils/model-billable-pricing-profile.util';
import type {
  ModelPriceObservationPoint,
  PublicModelProviderOffer,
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

const PROMO_FRESHNESS_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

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
 * Derive public provider offers (with active promo detection and cheapest-offer
 * tagging) from the logical model's offers, routing switches, and recent price
 * observations.
 */
export function buildPublicModelProviders(
  logicalModelId: string,
  sources: readonly OfferSourceSnapshot[],
  settingsByProvider: ReadonlyMap<string, boolean>,
  observations: readonly ModelPriceObservationPoint[],
  now = new Date(),
): PublicModelProviderOffer[] {
  const latestByEndpoint = new Map<string, ModelPriceObservationPoint>();
  for (const observation of observations) {
    const key = `${observation.provider}:${observation.endpoint}`;
    const existing = latestByEndpoint.get(key);
    if (
      !existing ||
      Date.parse(observation.observedAt) > Date.parse(existing.observedAt)
    ) {
      latestByEndpoint.set(key, observation);
    }
  }

  const offers: PublicModelProviderOffer[] = sources.map((offer) => {
    const source = offer.executionModel;
    const profile = projectModelBillablePricingProfile(
      source,
      source.providerContracts,
    );
    const pricing = profile.reviewedPricing;
    const rates = pricing?.rates ?? [];
    const prices = rates
      .map((rate) => rate.unitPriceUsd)
      .filter((price) => Number.isFinite(price) && price >= 0);
    const minUnitPriceUsd = prices.length
      ? Math.min(...prices)
      : (source.providerCostUsd ?? null);
    const maxUnitPriceUsd = prices.length
      ? Math.max(...prices)
      : (source.providerCostUsd ?? null);
    const latest = latestByEndpoint.get(
      `${source.provider}:${source.endpoint}`,
    );
    const promoValid = Boolean(
      latest?.isPromotion &&
        latest.eventType === 'PROMO_DETECTED' &&
        (latest.promoEndsAt
          ? Date.parse(latest.promoEndsAt) > now.getTime()
          : now.getTime() - Date.parse(latest.observedAt) <=
            PROMO_FRESHNESS_WINDOW_MS),
    );
    const isActive =
      offer.isActive &&
      source.isActive &&
      !source.isDeleted &&
      settingsByProvider.get(source.provider) !== false;

    return {
      billingUnit: rates[0]?.unit ?? null,
      endpoint: source.endpoint,
      id: offer.id,
      isActive,
      isCheapest: false,
      isPrimary: source.id === logicalModelId,
      isPromotionActive: promoValid,
      maxUnitPriceUsd,
      minUnitPriceUsd,
      priority: offer.priority,
      promoDiscountPct: promoValid ? (latest?.promoDiscountPct ?? null) : null,
      promoEndsAt: promoValid ? (latest?.promoEndsAt ?? null) : null,
      provider: source.provider,
      rates,
      sourceUrl: pricing?.sourceUrl ?? null,
      verifiedAt: pricing?.verifiedAt ?? null,
    };
  });

  // Prices in different billing units (per output, per second) never compare.
  const priced = offers.filter(
    (offer) => offer.isActive && offer.minUnitPriceUsd !== null,
  );
  const comparisonUnit =
    (priced.find((offer) => offer.isPrimary) ?? priced[0])?.billingUnit ?? null;
  const pricedActive = priced.filter(
    (offer) => offer.billingUnit === comparisonUnit,
  );
  if (pricedActive.length > 0) {
    const lowest = Math.min(
      ...pricedActive.map((offer) => offer.minUnitPriceUsd ?? Infinity),
    );
    for (const offer of pricedActive) {
      if (offer.minUnitPriceUsd === lowest) {
        offer.isCheapest = true;
      }
    }
  }

  return offers.sort(
    (left, right) =>
      Number(right.isActive) - Number(left.isActive) ||
      (left.minUnitPriceUsd ?? Infinity) -
        (right.minUnitPriceUsd ?? Infinity) ||
      left.priority - right.priority ||
      left.provider.localeCompare(right.provider),
  );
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
