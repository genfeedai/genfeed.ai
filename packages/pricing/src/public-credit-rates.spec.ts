import type { ModelBillablePricingProfile } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import { quoteModelBillablePricing } from './model-billable-quote';
import { creditsForUnits, listPublicCreditRates } from './public-credit-rates';
import { findReviewedRateSheetEntry } from './reviewed-rates';

type Rate = NonNullable<
  ModelBillablePricingProfile['reviewedPricing']
>['rates'][number];

function profile(
  provider: string,
  rates: Rate[],
  overrides: Partial<ModelBillablePricingProfile> = {},
): ModelBillablePricingProfile {
  return {
    cost: 0,
    costPerUnit: null,
    hasPendingRate: false,
    isActive: true,
    isDeleted: false,
    isFree: false,
    key: 'vendor/model',
    minCost: null,
    pricingType: 'per-second',
    provider,
    providerCostUsd: null,
    rateVersion: 'v1',
    requiredSelectorKeys: [],
    requiresReviewedRates: true,
    reviewedPricing: {
      currency: 'USD',
      rates,
      reviewStatus: 'approved',
      sourceUrl: 'https://example.com/pricing',
      verifiedAt: '2026-12-01T00:00:00.000Z',
      version: 'v1',
    },
    ...overrides,
  };
}

function output(unitPriceUsd: number, when = {}, more = {}): Rate {
  return { component: 'output', unit: 'second', unitPriceUsd, when, ...more };
}

describe('listPublicCreditRates', () => {
  it('states one price per size for Seedream 5.5 on fal', () => {
    const entry = findReviewedRateSheetEntry(
      'fal',
      'bytedance/seedream/v5.5/text-to-image',
    );
    const model = profile('fal', [...(entry?.rates ?? [])]);

    expect(
      listPublicCreditRates(model.key, [model], 1.5).map((rate) => [
        rate.when.resolution,
        creditsForUnits(rate.creditsPerUnit, 1),
      ]),
    ).toEqual([
      ['1.5K', 5],
      ['2K', 8],
      ['4K', 18],
    ]);
  });

  it('states the credits a quote charges, for every variant', () => {
    const model = profile('fal', [
      output(0.07, { resolution: '720p' }),
      output(0.11, { resolution: '1080p' }),
    ]);
    const rates = listPublicCreditRates(model.key, [model], 1.5);

    expect(rates).toEqual([
      { creditsPerUnit: 10.5, unit: 'second', when: { resolution: '720p' } },
      { creditsPerUnit: 16.5, unit: 'second', when: { resolution: '1080p' } },
    ]);
    for (const { creditsPerUnit, when } of rates) {
      const quote = quoteModelBillablePricing(
        model,
        {
          duration: 5,
          modelKey: model.key,
          provider: model.provider,
          selectors: when,
        },
        1.5,
        '2026-12-02T00:00:00.000Z',
      );
      expect(quote).toMatchObject({
        snapshot: { credits: creditsForUnits(creditsPerUnit, 5) },
      });
    }
  });

  it('takes each variant from the offer with the lowest expense', () => {
    const rates = listPublicCreditRates(
      'vendor/model',
      [
        profile('fal', [
          output(0.1, { resolution: '768P' }),
          output(0.2, { resolution: '2K' }),
        ]),
        profile('replicate', [
          output(0.12, { resolution: '768p' }),
          output(0.15, { resolution: '2k' }),
        ]),
      ],
      1,
    );

    expect(rates.map((rate) => rate.creditsPerUnit)).toEqual([10, 15]);
  });

  it('keeps the customer tariff when a cheaper provider serves the job', () => {
    const rates = listPublicCreditRates(
      'minimax/h3',
      [profile('fal', [output(0.06, { resolution: '768P' })])],
      1.5,
    );

    expect(rates[0]?.creditsPerUnit).toBe(12);
  });

  it('leaves out what is not a plain price per unit of output', () => {
    const rates = listPublicCreditRates(
      'vendor/model',
      [
        profile('fal', [
          output(0.1, { mode: 'included' }, { includedUnits: 5 }),
          output(0.1, { mode: 'minimum' }, { minimumUnits: 5 }),
          {
            component: 'input-second',
            unit: 'input-second',
            unitPriceUsd: 1,
            when: {},
          },
        ]),
        profile('replicate', [], { reviewedPricing: null }),
        profile('free', [output(0.1)], { isFree: true }),
      ],
      1.5,
    );

    expect(rates).toEqual([]);
  });

  it('never charges a job less than the minimum', () => {
    expect(creditsForUnits(0.1, 1)).toBe(2);
    expect(creditsForUnits(10.5, 5)).toBe(53);
  });
});
