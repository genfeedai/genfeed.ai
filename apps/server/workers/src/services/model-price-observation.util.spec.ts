import type { ReviewedProviderRate } from '@genfeedai/contracts/interfaces';
import {
  computePromotionDiscountPct,
  recordModelPriceObservation,
} from '@workers/services/model-price-observation.util';
import { describe, expect, it, vi } from 'vitest';

describe('model price observation util', () => {
  const listRates: ReviewedProviderRate[] = [
    {
      component: 'output',
      isPerOutput: true,
      unit: 'second',
      unitPriceUsd: 0.05,
      when: { resolution: '480p' },
    },
    {
      component: 'output',
      isPerOutput: true,
      unit: 'second',
      unitPriceUsd: 0.2,
      when: { resolution: '1080p' },
    },
  ];

  it('computes discount percentage when observed rates drop below list rates', () => {
    const promoRates = listRates.map((rate) => ({
      ...rate,
      unitPriceUsd: rate.unitPriceUsd * 0.5,
    }));

    expect(computePromotionDiscountPct(listRates, promoRates)).toBe(50);
    expect(computePromotionDiscountPct(listRates, listRates)).toBeNull();
  });

  it('records min/max USD and promotion metadata in the observation ledger', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'obs-1' });
    const observedAt = new Date('2026-12-08T10:00:00Z');

    await recordModelPriceObservation(
      { modelPriceObservation: { create } },
      {
        contractVersion: 'v1',
        endpoint: 'alibaba/happy-wan/text-to-video',
        eventType: 'PROMO_DETECTED',
        isPromotion: true,
        modelId: 'model-1',
        observedAt,
        promoDiscountPct: 50,
        provider: 'fal',
        rates: listRates,
        sourceUrl: 'https://fal.ai/models/alibaba/happy-wan/text-to-video',
      },
    );

    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        billingUnit: 'second',
        endpoint: 'alibaba/happy-wan/text-to-video',
        eventType: 'PROMO_DETECTED',
        isPromotion: true,
        maxUnitPriceUsd: 0.2,
        minUnitPriceUsd: 0.05,
        modelId: 'model-1',
        observedAt,
        promoDiscountPct: 50,
        provider: 'fal',
      }),
    });
  });
});
