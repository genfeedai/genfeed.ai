import {
  buildModelPriceHistory,
  buildPublicModelProviders,
  type OfferSourceSnapshot,
} from '@api/collections/models/utils/model-price-history.util';
import type { ModelPriceObservationPoint } from '@genfeedai/contracts/interfaces';
import type { ModelProviderContract } from '@genfeedai/prisma';
import { describe, expect, it } from 'vitest';

function makeSource(
  id: string,
  provider: string,
  endpoint: string,
  rates: Array<{ resolution: string; price: number }>,
): OfferSourceSnapshot {
  const contract = {
    conditionalDimensions: {},
    discoveredAt: new Date('2026-12-06T00:00:00Z'),
    endpoint,
    lastSeenAt: new Date('2026-12-08T00:00:00Z'),
    mappingStatus: 'supported',
    pricing: {
      currency: 'USD',
      rates: rates.map((rate) => ({
        component: 'output',
        isPerOutput: true,
        unit: 'second',
        unitPriceUsd: rate.price,
        when: { resolution: rate.resolution },
      })),
      source: 'provider-model-page',
      sourceUrl: `https://${provider}.example/${endpoint}`,
      verifiedAt: '2026-12-08T08:50:00Z',
    },
    provider,
    reviewStatus: 'approved',
    version: 'v1',
  } as unknown as ModelProviderContract;

  return {
    executionModel: {
      cost: 150,
      costPerUnit: 30,
      endpoint,
      hasAudioToggle: true,
      hasResolutionOptions: true,
      id,
      isActive: true,
      isDeleted: false,
      isFree: false,
      key: provider === 'replicate' ? endpoint : `fal/${endpoint}`,
      minCost: 60,
      pendingProviderContractVersion: null,
      pricingType: 'per-second',
      provider,
      providerContracts: [contract],
      providerCostUsd: 0.2,
      providerInputSchema: {},
      reviewedProviderContractVersion: 'v1',
    },
    id: `offer-${id}`,
    isActive: true,
    priority: provider === 'replicate' ? 0 : 1,
  };
}

describe('model price history and public provider offers', () => {
  const replicate = makeSource('rep-1', 'replicate', 'alibaba/happywan', [
    { price: 0.05, resolution: '480p' },
    { price: 0.1, resolution: '720p' },
    { price: 0.2, resolution: '1080p' },
  ]);
  const fal = makeSource('fal-1', 'fal', 'alibaba/happy-wan/text-to-video', [
    { price: 0.05, resolution: '480p' },
    { price: 0.1, resolution: '720p' },
    { price: 0.2, resolution: '1080p' },
  ]);

  it('marks active promotions and cheapest offers from recent observations', () => {
    const observations: ModelPriceObservationPoint[] = [
      {
        billingUnit: 'second',
        contractVersion: 'v2',
        currency: 'USD',
        endpoint: 'alibaba/happy-wan/text-to-video',
        eventType: 'PROMO_DETECTED',
        id: 'obs-1',
        isPromotion: true,
        maxUnitPriceUsd: 0.1,
        minUnitPriceUsd: 0.025,
        observedAt: '2026-12-06T21:15:00Z',
        promoDiscountPct: 50,
        promoEndsAt: '2026-12-14T23:59:59Z',
        provider: 'fal',
        rates: [],
        sourceUrl: 'https://fal.ai/models/alibaba/happy-wan/text-to-video',
      },
    ];

    const providers = buildPublicModelProviders(
      'rep-1',
      [replicate, fal],
      new Map(),
      observations,
      new Date('2026-12-08T10:00:00Z'),
    );

    const falOffer = providers.find((item) => item.provider === 'fal');
    const repOffer = providers.find((item) => item.provider === 'replicate');

    expect(falOffer).toMatchObject({
      isActive: true,
      isCheapest: true,
      isPromotionActive: true,
      promoDiscountPct: 50,
    });
    expect(repOffer).toMatchObject({
      isActive: true,
      isPrimary: true,
      isPromotionActive: false,
    });
  });

  it('never marks an offer cheapest across different billing units', () => {
    const perOutput = makeSource('beat-1', 'beatapi', 'seedance-2', [
      { price: 0.03, resolution: '720p' },
    ]);
    for (const contract of perOutput.executionModel.providerContracts) {
      const pricing = contract.pricing as { rates: { unit: string }[] };
      for (const rate of pricing.rates) rate.unit = 'output';
    }
    const providers = buildPublicModelProviders(
      'rep-1',
      [replicate, perOutput],
      new Map(),
      [],
      new Date('2026-12-08T10:00:00Z'),
    );
    // 0.03 per output is numerically lower, but not comparable with 0.05 per second.
    expect(
      providers.find((item) => item.provider === 'replicate')?.isCheapest,
    ).toBe(true);
    expect(
      providers.find((item) => item.provider === 'beatapi')?.isCheapest,
    ).toBe(false);
  });

  it('synthesizes baseline history points from reviewed contracts when ledger is empty', () => {
    const history = buildModelPriceHistory([replicate, fal], []);

    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({
      billingUnit: 'second',
      eventType: 'VERIFIED',
      maxUnitPriceUsd: 0.2,
      minUnitPriceUsd: 0.05,
    });
  });
});
