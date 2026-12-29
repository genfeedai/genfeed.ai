import {
  buildModelPriceHistory,
  type OfferSourceSnapshot,
} from '@api/collections/models/utils/model-price-history.util';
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

describe('buildModelPriceHistory', () => {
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
