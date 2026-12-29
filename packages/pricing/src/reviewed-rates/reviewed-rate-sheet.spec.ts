import { ModelCategory, ModelLifecycle } from '@genfeedai/contracts';
import {
  MODEL_KEYS,
  MODEL_PROVIDER_ASSOCIATIONS,
  UNIFIED_MODEL_CATALOG,
} from '@genfeedai/contracts/constants';
import type { ModelBillablePricingProfile } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import {
  quoteModelBillableCompletion,
  quoteModelBillablePricing,
} from '../model-billable-quote';
import { classifyModelPricingAttention } from '../model-pricing-attention';
import { hashReviewedProviderRates } from '../reviewed-rate-hash';
import {
  findReviewedRateSheetEntry,
  REVIEWED_RATE_SHEET_ENTRIES,
  UNPRICED_MODELS,
} from './index';
import { unpricedReason } from './unpriced-models';

function profileFor(
  entry: (typeof REVIEWED_RATE_SHEET_ENTRIES)[number],
): ModelBillablePricingProfile {
  const version = hashReviewedProviderRates(entry.rates);
  return {
    cost: 0,
    costPerUnit: null,
    hasPendingRate: false,
    isActive: true,
    isDeleted: false,
    isFree: false,
    key: entry.endpoint,
    minCost: null,
    pricingType: 'flat',
    provider: entry.provider,
    providerCostUsd: null,
    rateVersion: version,
    requiredSelectorKeys: [],
    requiresReviewedRates: true,
    reviewedPricing: {
      currency: 'USD',
      invariantSelectors: entry.invariantSelectors,
      rates: [...entry.rates],
      reviewStatus: 'approved',
      sourceUrl: entry.sourceUrl,
      verifiedAt: entry.verifiedAt,
      version,
    },
  };
}

describe('reviewed rate sheet', () => {
  it.each([
    [
      'fal-ai/nano-banana',
      MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
      'fal',
      undefined,
      0.0398,
      0.039,
    ],
    [
      'fal-ai/nano-banana/edit',
      MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
      'fal',
      undefined,
      0.0398,
      0.039,
    ],
    [
      'google/gemini-omni-1.2-flash',
      MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH,
      'replicate',
      '360p',
      0.035,
      0.0273,
    ],
    [
      'google/gemini-omni-1.2-flash',
      MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH,
      'replicate',
      '720p',
      0.105,
      0.0819,
    ],
    [
      'google/gemini-omni-1.2-flash',
      MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH,
      'replicate',
      '1080p',
      0.155,
      0.1229,
    ],
    [
      'google/gemini-omni-1.2-flash',
      MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH,
      'replicate',
      '4k',
      0.31,
      0.2457,
    ],
  ] as const)(
    'preserves the original tariff with only %s eligible, case %#',
    (endpoint, key, provider, resolution, expense, retail) => {
      const row = findReviewedRateSheetEntry(provider, endpoint);
      if (!row) throw new Error('missing alternate tariff');
      const duration = resolution ? 10 : 1;
      const quote = quoteModelBillablePricing(
        { ...profileFor(row), key },
        {
          modelKey: key,
          provider,
          ...(resolution ? { duration, selectors: { resolution } } : {}),
        },
        10,
        '2026-12-31T00:00:00Z',
      );
      if (quote.status !== 'priced') throw new Error(quote.reason);
      expect(quote.snapshot.providerCostUsd).toBeCloseTo(duration * expense);
      const credits = Math.round(retail * duration * 1000);
      expect(quote.snapshot.credits).toBe(credits);
      expect(
        quoteModelBillableCompletion(quote.snapshot, {
          completedOutputs: 1,
          successfulRequests: 1,
        }),
      ).toMatchObject({ status: 'priced', credits });
    },
  );
  it.each([
    ['480p', 0.66, 74],
    ['1080p', 2.46, 296],
  ] as const)(
    'records current Kling 4.5 fal expense at %s without changing settlement',
    (resolution, expense, credits) => {
      for (const endpoint of [
        'kling/v4.5-preview/text-to-video',
        'kling/v4.5-preview/image-to-video',
      ]) {
        const row = findReviewedRateSheetEntry('fal', endpoint);
        if (!row) throw new Error('missing fal tariff');
        for (const key of [
          MODEL_KEYS.FAL_KLING_V4_5_PREVIEW,
          'kwaivgi/kling-v4.5-preview',
          endpoint,
        ]) {
          const quote = quoteModelBillablePricing(
            { ...profileFor(row), key },
            {
              modelKey: key,
              provider: 'fal',
              duration: 10,
              selectors: { resolution },
            },
            1.5,
            '2026-12-31T00:00:00Z',
          );
          if (quote.status !== 'priced') throw new Error(quote.reason);
          expect(quote.snapshot.providerCostUsd).toBeCloseTo(expense);
          expect(quote.snapshot.credits).toBe(credits);
          expect(
            quoteModelBillableCompletion(quote.snapshot, {
              completedOutputs: 1,
              successfulRequests: 1,
            }),
          ).toMatchObject({ status: 'priced', credits });
        }
      }
    },
  );

  it.each([
    ['480p', 0.2, 30],
    ['768p', 0.35, 30],
    ['1080p', 0.75, 90],
    ['2k', 0.75, 90],
  ] as const)(
    'keeps HeyGen Video 1 customer credits on either offer at %s',
    (resolution, expense, credits) => {
      expect(UNPRICED_MODELS[MODEL_KEYS.HEYGEN_VIDEO]).toBeUndefined();
      for (const [provider, endpoint] of [
        ['heygen', MODEL_KEYS.HEYGEN_VIDEO],
        ['fal', 'heygen/heygen-video/text-to-video'],
      ]) {
        const row = findReviewedRateSheetEntry(provider, endpoint);
        if (!row) throw new Error('Missing published HeyGen rates');
        const key = MODEL_KEYS.FAL_HEYGEN_VIDEO;
        const quote = quoteModelBillablePricing(
          { ...profileFor(row), key },
          { modelKey: key, provider, duration: 10, selectors: { resolution } },
          1.5,
          '2026-12-31T00:00:00Z',
        );
        if (quote.status !== 'priced') throw new Error(quote.reason);
        expect(quote.snapshot.providerCostUsd).toBeCloseTo(expense);
        expect(quote.snapshot.credits).toBe(credits);
        expect(
          quoteModelBillableCompletion(quote.snapshot, {
            completedOutputs: 1,
            successfulRequests: 1,
          }),
        ).toMatchObject({ status: 'priced', credits });
      }
    },
  );

  it('covers every provider offer association with reviewed provider pricing', () => {
    for (const offer of MODEL_PROVIDER_ASSOCIATIONS)
      expect(
        findReviewedRateSheetEntry(offer.provider, offer.endpoint),
        offer.executionModelKey,
      ).toBeDefined();
  });

  it('has one valid public-price entry per provider endpoint', () => {
    const seen = new Set<string>();
    for (const entry of REVIEWED_RATE_SHEET_ENTRIES) {
      const id = `${entry.provider}:${entry.endpoint}`;
      expect(seen.has(id), `duplicate ${id}`).toBe(false);
      seen.add(id);
      expect(entry.sourceUrl).toMatch(/^https:\/\//);
      expect(Number.isFinite(Date.parse(entry.verifiedAt))).toBe(true);
      expect(entry.rates.length).toBeGreaterThan(0);
      for (const rate of entry.rates) {
        expect(rate.unitPriceUsd, id).toBeGreaterThan(0);
        // Public list prices only: no margin or commercial fields.
        expect(Object.keys(rate).sort()).not.toContain('margin');
      }
    }
  });

  it('prices every declared variant of every entry', () => {
    const now = new Date(
      Math.max(
        ...REVIEWED_RATE_SHEET_ENTRIES.map((entry) =>
          Date.parse(entry.verifiedAt),
        ),
      ),
    );
    for (const entry of REVIEWED_RATE_SHEET_ENTRIES)
      expect(
        classifyModelPricingAttention({
          category: entry.rates.every((rate) => rate.unit.endsWith('-token'))
            ? ModelCategory.TEXT
            : ModelCategory.VIDEO,
          hasTokenPricing: entry.rates.every((rate) =>
            rate.unit.endsWith('-token'),
          ),
          isActive: true,
          isFree: false,
          margin: 3.33,
          now,
          profile: profileFor(entry),
          provider: entry.provider,
        }),
        entry.endpoint,
      ).toEqual([]);
  });

  const flux3Costs = {
    '768sq': 0.041,
    '1k': 0.048,
    '1.5k': 0.07,
    '2k': 0.1,
    '4k': 0.607,
  };
  it.each([
    ['black-forest-labs/flux-3-image', flux3Costs],
    ['black-forest-labs/flux-3-image-edit', flux3Costs],
    ['alibaba/wan-3', { '480p': 0.05, '720p': 0.1, '1080p': 0.2 }],
  ])('prices %s at what Replicate charges', (endpoint, costs) => {
    const entry = findReviewedRateSheetEntry('replicate', endpoint);
    expect(
      Object.fromEntries(
        (entry?.rates ?? []).map((rate) => [
          rate.when.resolution,
          rate.unitPriceUsd,
        ]),
      ),
    ).toEqual(costs);
  });

  it('covers every paid, non-retired catalog model with an entry or an explicit unpriced reason', () => {
    const uncovered: string[] = [];
    for (const model of UNIFIED_MODEL_CATALOG) {
      // An inactive model needs a price before it is switched on, so it is
      // covered too. Chat models settle on actual token usage from
      // per-million rates.
      if (
        model.lifecycle === ModelLifecycle.RETIRED ||
        model.isFree ||
        model.category === ModelCategory.TEXT
      )
        continue;
      const endpoint = model.endpoint ?? model.key;
      const hasEntry = Boolean(
        findReviewedRateSheetEntry(model.provider, endpoint),
      );
      if (!hasEntry && !unpricedReason(model.provider, model.key))
        uncovered.push(model.key);
    }
    expect(uncovered).toEqual([]);
  });

  it('prices the exact Klein target and repeats the same measured inputs for each request', () => {
    const modelKey = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B;
    const entry = findReviewedRateSheetEntry('replicate', modelKey);
    expect(UNPRICED_MODELS[modelKey]).toBeUndefined();
    if (!entry) throw new Error('Missing Klein rate');
    const quote = (inputMegapixels?: number, outputs = 1, output = '1') =>
      quoteModelBillablePricing(
        profileFor(entry),
        {
          provider: 'replicate',
          modelKey,
          selectors: { output_megapixels: output },
          outputs,
          requests: outputs,
          inputMegapixels,
        },
        1.5,
        entry.verifiedAt,
      );
    expect(quote().status).toBe('unresolved');
    expect(quote(0, 1, '3').status).toBe('unresolved');
    expect(quote(0)).toMatchObject({
      snapshot: { credits: 2, providerCostUsd: 0.001 },
    });
    expect(quote(1.048576, 1, '0.5')).toMatchObject({
      snapshot: { credits: 2, providerCostUsd: 0.001548576 },
    });
    for (const [megapixels, credits] of [
      [12, 2],
      [16, 3],
      [20, 4],
      [24, 4],
    ] as const) {
      expect(quote(megapixels)).toMatchObject({ snapshot: { credits } });
    }
    const batch = quote(20, 2);
    expect(batch).toMatchObject({
      snapshot: { credits: 7, providerCostUsd: 0.042 },
    });
    if (batch.status !== 'priced') throw new Error('Batch quote missing');
    expect(
      quoteModelBillableCompletion(batch.snapshot, {
        completedOutputs: 2,
        successfulRequests: 2,
      }),
    ).toMatchObject({ credits: 7 });
    expect(
      quoteModelBillableCompletion(batch.snapshot, {
        completedOutputs: 1,
        successfulRequests: 1,
        inputMegapixels: 20,
      }),
    ).toMatchObject({ credits: 4 });
  });
  it('keeps input-megapixel models unresolved until dispatch can meter them', () => {
    for (const endpoint of [
      'black-forest-labs/flux-2-dev',
      'black-forest-labs/flux-2-flex',
    ]) {
      expect(findReviewedRateSheetEntry('replicate', endpoint)).toBeUndefined();
      expect(UNPRICED_MODELS[endpoint]).toContain(
        'dispatch does not supply input megapixels',
      );
    }
  });

  it.each([
    ['minimax/h3', { resolution: '768P' }, 4, 15, 1.52],
    ['minimax/h3', { resolution: '768P' }, 4, 0, 0.32],
    ['minimax/h3', { resolution: '2K' }, 4, 15, 2.47],
    ['minimax/h3-lite', { resolution: '768P' }, 4, 15, 0.76],
    ['minimax/h3-lite', { resolution: '480P' }, 4, 15, 0.475],
    ['minimax/h3-highspeed', {}, 4, 15, 1.14],
  ])(
    'bills %s reference video seconds at the output rate (%o, %s s out, %s s reference)',
    (endpoint, selectors, duration, inputDuration, expected) => {
      const entry = findReviewedRateSheetEntry('replicate', endpoint);
      if (!entry) throw new Error(`missing ${endpoint} entry`);
      const quote = quoteModelBillablePricing(
        profileFor(entry),
        {
          duration,
          inputDuration,
          modelKey: entry.endpoint,
          provider: 'replicate',
          selectors,
        },
        1,
        entry.verifiedAt,
      );
      if (quote.status !== 'priced') throw new Error(quote.reason);
      expect(quote.snapshot.providerCostUsd).toBeCloseTo(expected, 10);
    },
  );

  it('does not price a MiniMax H3 request that has reference video but no measured seconds', () => {
    const entry = findReviewedRateSheetEntry('replicate', 'minimax/h3');
    if (!entry) throw new Error('missing minimax/h3 entry');
    const quote = quoteModelBillablePricing(
      profileFor(entry),
      {
        duration: 4,
        modelKey: entry.endpoint,
        provider: 'replicate',
        selectors: { resolution: '768P' },
      },
      1,
      entry.verifiedAt,
    );
    expect(quote.status).not.toBe('priced');
  });

  it('prices Topaz image upscales per started 24 MP output block at $0.08', () => {
    const entry = findReviewedRateSheetEntry(
      'replicate',
      'topazlabs/image-upscale',
    );
    if (!entry) throw new Error('missing Topaz image entry');
    const profile = profileFor(entry);
    const cost = (width: number, height: number) => {
      const quote = quoteModelBillablePricing(
        profile,
        {
          height,
          modelKey: entry.endpoint,
          provider: 'replicate',
          width,
        },
        1,
        entry.verifiedAt,
      );
      if (quote.status !== 'priced') throw new Error(quote.reason);
      return quote.snapshot.providerCostUsd;
    };
    // 4x of 1024x1024 is 16.8 MP; 6x of 1024x768 is 28.3 MP; 96 MP exactly.
    expect(cost(4096, 4096)).toBeCloseTo(0.08, 10);
    expect(cost(6144, 4608)).toBeCloseTo(0.16, 10);
    expect(cost(12000, 8000)).toBeCloseTo(0.32, 10);
  });

  it.each([
    ['360p', false, 0.125],
    ['720p', true, 0.3],
    ['1080p', false, 0.45],
  ])(
    'prices fal PixVerse V6 at %s with audio %s for five seconds at $%s',
    (resolution, hasAudio, expected) => {
      const entry = findReviewedRateSheetEntry(
        'fal',
        'fal-ai/pixverse/v6/text-to-video',
      );
      if (!entry) throw new Error('missing fal PixVerse entry');
      const quote = quoteModelBillablePricing(
        profileFor(entry),
        {
          duration: 5,
          modelKey: entry.endpoint,
          provider: 'fal',
          selectors: { generate_audio_switch: hasAudio, resolution },
        },
        1,
        entry.verifiedAt,
      );
      if (quote.status !== 'priced') throw new Error(quote.reason);
      expect(quote.snapshot.providerCostUsd).toBeCloseTo(expected, 10);
    },
  );

  // Read from each model page on 2026-12-14.
  it.each([
    ['fal-ai/flux-2/klein/4b', { height: 1000, width: 1000 }, 0.005],
    [
      'recraft/v4.1/flash/v2/text-to-image',
      { height: 2048, width: 2048 },
      0.007,
    ],
    ['sand-ai/magi-2/text-to-video', { duration: 5 }, 0.5],
  ])('prices fal %s at the page rate', (endpoint, request, expected) => {
    const entry = findReviewedRateSheetEntry('fal', endpoint);
    if (!entry) throw new Error(`missing fal entry for ${endpoint}`);
    const quote = quoteModelBillablePricing(
      profileFor(entry),
      { ...request, modelKey: entry.endpoint, provider: 'fal' },
      1,
      entry.verifiedAt,
    );
    if (quote.status !== 'priced') throw new Error(quote.reason);
    expect(quote.snapshot.providerCostUsd).toBeCloseTo(expected, 10);
  });

  it.each([
    ['fal-ai/kling-video/v3/pro/text-to-video', false, 0.56],
    ['fal-ai/kling-video/v3/pro/image-to-video', true, 0.84],
    ['fal-ai/kling-video/v3/standard/text-to-video', false, 0.42],
    ['fal-ai/kling-video/v3/standard/image-to-video', true, 0.63],
  ])(
    'prices fal %s with audio %s for five seconds at $%s',
    (endpoint, hasAudio, expected) => {
      const entry = findReviewedRateSheetEntry('fal', endpoint);
      if (!entry) throw new Error(`missing fal entry for ${endpoint}`);
      const quote = quoteModelBillablePricing(
        profileFor(entry),
        {
          duration: 5,
          modelKey: entry.endpoint,
          provider: 'fal',
          selectors: { generate_audio: hasAudio },
        },
        1,
        entry.verifiedAt,
      );
      if (quote.status !== 'priced') throw new Error(quote.reason);
      expect(quote.snapshot.providerCostUsd).toBeCloseTo(expected, 10);
    },
  );

  it.each([
    // [endpoint, variant, resolution, expected provider USD for 5 s]
    ['kwaivgi/kling-v4-flash', 'no-video-input', undefined, 0.47],
    ['kwaivgi/kling-v4-flash', 'video-input', undefined, 0.63],
    ['kwaivgi/kling-v4.0', 'no-video-input', '720p', 0.785],
    ['kwaivgi/kling-v4.0', 'video-input', '720p', 0.94],
    ['kwaivgi/kling-v4.0', 'video-input', '1080p', 1.41],
  ])(
    'prices replicate %s (%s, %s) for five seconds at $%s',
    (endpoint, variant, resolution, expected) => {
      const entry = findReviewedRateSheetEntry('replicate', endpoint);
      if (!entry) throw new Error(`missing replicate entry for ${endpoint}`);
      const quote = quoteModelBillablePricing(
        profileFor(entry),
        {
          duration: 5,
          modelKey: entry.endpoint,
          provider: 'replicate',
          ...(variant === 'video-input' ? { inputDuration: 5 } : {}),
          selectors: {
            model_variant: variant,
            ...(resolution ? { resolution } : {}),
          },
        },
        1,
        entry.verifiedAt,
      );
      if (quote.status !== 'priced') throw new Error(quote.reason);
      expect(quote.snapshot.providerCostUsd).toBeCloseTo(expected, 10);
    },
  );

  it.each([
    ['replicate', 'alibaba/happywan', '480p', 0.25],
    ['replicate', 'alibaba/happywan', '720p', 0.5],
    ['replicate', 'alibaba/happywan', '1080p', 1.0],
    ['fal', 'alibaba/happy-wan/text-to-video', '480p', 0.25],
    ['fal', 'alibaba/happy-wan/image-to-video', '720p', 0.5],
    ['fal', 'alibaba/happy-wan/reference-to-video', '1080p', 1.0],
  ] as const)(
    'prices %s %s at %s for five seconds at $%s',
    (provider, endpoint, resolution, expected) => {
      const entry = findReviewedRateSheetEntry(provider, endpoint);
      if (!entry) throw new Error(`missing ${provider} entry for ${endpoint}`);
      const quote = quoteModelBillablePricing(
        profileFor(entry),
        {
          duration: 5,
          modelKey: entry.endpoint,
          provider,
          selectors: { resolution },
        },
        1,
        entry.verifiedAt,
      );
      if (quote.status !== 'priced') throw new Error(quote.reason);
      expect(quote.snapshot.providerCostUsd).toBeCloseTo(expected, 10);
    },
  );

  it.each([
    // [endpoint, width, height, expected provider USD]
    ['microsoft/mai-image-2.7/text-to-image', 1024, 1024, 0.037557],
    ['microsoft/mai-image-2.7/text-to-image', 768, 1360, 0.037557],
    ['microsoft/mai-image-2.7/text-to-image', 2048, 2048, 0.147029],
    ['microsoft/mai-image-2.7/edit', 1024, 1024, 0.053957],
    ['microsoft/mai-image-2.7/flash/text-to-image', 1024, 1024, 0.011102],
    ['microsoft/mai-image-2.7/flash/edit', 1024, 1024, 0.016252],
    ['microsoft/mai-image-2.7/flash/edit', 2048, 2048, 0.04845],
  ])(
    'prices fal %s at %sx%s for $%s: output per megapixel from a 1.05 MP floor plus the allowance',
    (endpoint, width, height, expected) => {
      const entry = findReviewedRateSheetEntry('fal', endpoint);
      if (!entry) throw new Error(`missing fal entry for ${endpoint}`);
      const quote = quoteModelBillablePricing(
        profileFor(entry),
        { height, modelKey: entry.endpoint, provider: 'fal', width },
        1,
        entry.verifiedAt,
      );
      if (quote.status !== 'priced') throw new Error(quote.reason);
      expect(quote.snapshot.providerCostUsd).toBeCloseTo(expected, 6);
    },
  );

  it('keeps the Higgsfield estimate separate from the fal price', () => {
    const endpoint = 'bytedance/seedance-2.5/image-to-video';
    expect(unpricedReason('higgsfield', endpoint)).toContain('Higgsfield');
    expect(findReviewedRateSheetEntry('higgsfield', endpoint)).toBeUndefined();
    expect(findReviewedRateSheetEntry('fal', endpoint)).toBeDefined();
  });

  it('charges only documented Klein sizes and rejects conflicting selectors', () => {
    const entry = findReviewedRateSheetEntry(
      'fal',
      'blackforestlabs/flux-3/klein/edit-image/lora',
    );
    if (!entry) throw new Error('Missing fal rate');
    const quote = (
      width?: number,
      height?: number,
      selectors?: Record<string, number>,
    ) =>
      quoteModelBillablePricing(
        profileFor(entry),
        {
          modelKey: entry.endpoint,
          provider: 'fal',
          width,
          height,
          selectors,
          outputs: 2,
        },
        1.5,
        entry.verifiedAt,
      );
    expect(quote(2048, 2048)).toMatchObject({
      status: 'priced',
      snapshot: { providerCostUsd: 0.0374 },
    });
    expect(quote(768, 1024).status).toBe('unresolved');
    expect(quote(4096, 4096, { width: 768, height: 768 }).status).toBe(
      'unresolved',
    );
    expect(
      quote(undefined, undefined, { width: 768, height: 768 }).status,
    ).toBe('unresolved');
  });

  it.each([
    [
      'alibaba/happy-wan/prime/reference-to-video',
      '720p',
      { inputDuration: 5 },
      1.12,
    ],
    ['minimax/h3/reference-to-video', '768P', { references: 6 }, 0.38],
    [
      'minimax/h3-max-turbo/reference-to-video',
      '768P',
      { inputTokens: 5096 },
      0.224,
    ],
    ['blackforestlabs/flux-3.1/fast/image-to-video', '2160p', {}, 1.95],
    ['blackforestlabs/flux-3.1/fast/text-to-video', '1440p', {}, 1.3],
    ['alibaba/happy-wan/us/prime/text-to-video', '1080p', {}, 1.4],
    ['minimax/h3/text-to-video/lora', '768P', {}, 0.375],
    ['pixverse/v7/image-to-video', '720p', {}, 0.3552],
    ['pixverse/v7/text-to-video', '2k', {}, 1.332],
  ] as const)(
    'meters fal %s at the selected tier',
    (endpoint, resolution, usage, cost) => {
      const entry = findReviewedRateSheetEntry('fal', endpoint);
      if (!entry) throw new Error(endpoint);
      const quote = quoteModelBillablePricing(
        profileFor(entry),
        {
          modelKey: endpoint,
          provider: 'fal',
          duration: 5,
          selectors: { resolution },
          ...usage,
        },
        1.5,
        entry.verifiedAt,
      );
      expect(quote).toMatchObject({
        status: 'priced',
        snapshot: { providerCostUsd: cost },
      });
    },
  );

  it('uses the Seedance reference tariff for both durations only with measured video input', () => {
    const entry = findReviewedRateSheetEntry(
      'fal',
      'bytedance/seedance-2.5/reference-to-video',
    );
    if (!entry) throw new Error('Missing fal rate');
    const model = profileFor(entry);
    const pricing = model.reviewedPricing;
    if (!pricing) throw new Error(entry.endpoint);
    const quote = (
      video_urls: string[],
      inputDuration: number,
      framesPerSecond = 24,
    ) =>
      quoteModelBillablePricing(
        {
          ...model,
          reviewedPricing: {
            ...pricing,
            variantRules: entry.variantRules,
          },
        },
        {
          modelKey: entry.endpoint,
          provider: 'fal',
          duration: 5,
          inputDuration,
          referenceEvidenceHash: 'a'.repeat(64),
          width: 1280,
          height: 720,
          framesPerSecond,
          selectors: { resolution: '720p' },
        },
        1.5,
        entry.verifiedAt,
        { kind: 'dispatch', input: { video_urls } },
      );
    expect(quote([], 0)).toMatchObject({
      status: 'priced',
      snapshot: { providerCostUsd: 2.3112 },
    });
    expect(quote(['video'], 2)).toMatchObject({
      status: 'priced',
      snapshot: { providerCostUsd: 1.93536 },
    });
    expect(quote(['video'], 0).status).toBe('unresolved');
    expect(quote([], 2).status).toBe('unresolved');
    expect(quote([], 0, 12).status).toBe('unresolved');
  });

  it('never lists a model as both priced and unpriced', () => {
    for (const entry of REVIEWED_RATE_SHEET_ENTRIES)
      expect(
        unpricedReason(entry.provider, entry.endpoint),
        entry.endpoint,
      ).toBeUndefined();
  });
  it.each([
    [3, 0.63],
    [5, 0.63],
    [12, 1.071],
  ])(
    'bills Flash output plus max(input %s s, output) at $%s',
    (inputDuration, expected) => {
      const entry = findReviewedRateSheetEntry(
        'replicate',
        'kwaivgi/kling-v4-flash',
      );
      if (!entry) throw new Error('Missing Flash tariff');
      const quote = quoteModelBillablePricing(
        profileFor(entry),
        {
          modelKey: entry.endpoint,
          provider: entry.provider,
          duration: 5,
          inputDuration,
          selectors: { model_variant: 'video-input' },
        },
        1,
        entry.verifiedAt,
        { kind: 'dispatch', input: { base_video: 'owned-source' } },
      );
      expect(quote).toMatchObject({
        status: 'priced',
        snapshot: { providerCostUsd: expected },
      });
    },
  );
  it('refuses a video-input tariff without measured input duration', () => {
    const entry = findReviewedRateSheetEntry(
      'replicate',
      'kwaivgi/kling-v4-flash',
    );
    if (!entry) throw new Error('Missing Flash tariff');
    expect(
      quoteModelBillablePricing(
        profileFor(entry),
        {
          modelKey: entry.endpoint,
          provider: entry.provider,
          duration: 5,
          selectors: { model_variant: 'video-input' },
        },
        1,
        entry.verifiedAt,
        { kind: 'dispatch', input: { base_video: 'owned-source' } },
      ),
    ).toMatchObject({ status: 'unresolved' });
  });
});
