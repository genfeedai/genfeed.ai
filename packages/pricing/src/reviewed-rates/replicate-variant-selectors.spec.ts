import type {
  ModelBillablePricingProfile,
  ModelBillableQuoteRequest,
  ReviewedVariantRule,
} from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import {
  quoteModelBillableCompletion,
  quoteModelBillablePricing,
} from '../model-billable-quote';
import { applyMargin } from '../plans-pricing';
import { hashReviewedProviderRates } from '../reviewed-rate-hash';
import { mapReplicateBillingTiers } from './replicate-billing-tiers';
import { REPLICATE_VARIANT_SELECTORS } from './replicate-variant-selectors';
import { REPLICATE_VARIANT_FIXTURES } from './replicate-variants.fixture';
import { REVIEWED_RATE_SHEET_ENTRIES } from './reviewed-rate-sheet.data';
import { hashReviewedRateSheetEntry } from './reviewed-rate-sheet-hash';
import { parseReviewedVariantRules } from './variant-rule-validation';
import { resolveVariantSelectors } from './variant-selectors';

function mapped(endpoint: string) {
  const fixture = REPLICATE_VARIANT_FIXTURES[endpoint];
  if (!fixture) throw new Error(`Missing evidence ${endpoint}`);
  const result = mapReplicateBillingTiers(
    fixture.tiers,
    fixture.inputProperties,
    endpoint,
  );
  if (result.status !== 'ok') throw new Error(result.reason);
  return result;
}
function profile(endpoint: string): ModelBillablePricingProfile {
  const mapping = mapped(endpoint);
  return {
    key: endpoint,
    provider: 'replicate',
    isActive: true,
    isDeleted: false,
    isFree: false,
    pricingType: 'conditional',
    providerCostUsd: null,
    cost: 0,
    costPerUnit: null,
    minCost: null,
    rateVersion: 'v1',
    requiresReviewedRates: true,
    hasPendingRate: false,
    requiredSelectorKeys: mapping.selectorKeys,
    reviewedPricing: {
      version: 'v1',
      currency: 'USD',
      sourceUrl: `https://replicate.com/${endpoint}`,
      verifiedAt: '2026-10-05T00:00:00Z',
      reviewStatus: 'approved',
      rates: mapping.rates,
      variantRules: mapping.variantRules,
    },
  };
}
function rules(endpoint = 'openai/gpt-image-2'): ReviewedVariantRule[] {
  return mapped(endpoint).variantRules ?? [];
}
const date = '2026-10-05T00:00:00Z';

describe('checked-in Replicate variant selectors', () => {
  it('derives Seedance Mini video-input tariffs from real inputs', () => {
    const mini = mapped('bytedance/seedance-2.0-mini');
    expect(mini.rates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          unitPriceUsd: 0.09,
          when: { model_variant: 'non_video_in', resolution: '720p' },
        }),
        expect.objectContaining({
          unitPriceUsd: 0.11,
          when: { model_variant: 'video_in', resolution: '720p' },
        }),
      ]),
    );
    expect(
      resolveVariantSelectors(mini.variantRules ?? [], {
        kind: 'dispatch',
        input: { reference_videos: [] },
      }),
    ).toMatchObject({
      status: 'ok',
      selectors: { model_variant: 'non_video_in' },
    });
    expect(
      resolveVariantSelectors(mini.variantRules ?? [], {
        kind: 'dispatch',
        input: { reference_videos: ['https://example.test/video.mp4'] },
      }),
    ).toMatchObject({ status: 'ok', selectors: { model_variant: 'video_in' } });
  });
  it('prices P-Image-2 by mode and megapixels, and refuses an unlisted size', () => {
    const pImage2 = mapped('prunaai/p-image-2');
    const priceOf = (input: Record<string, unknown>) => {
      const resolved = resolveVariantSelectors(pImage2.variantRules ?? [], {
        input,
        kind: 'dispatch',
      });
      if (resolved.status !== 'ok') return resolved.status;
      return pImage2.rates
        .filter((rate) =>
          Object.entries(rate.when ?? {}).every(
            ([key, value]) => resolved.selectors[key] === value,
          ),
        )
        .map((rate) => [rate.unit, rate.unitPriceUsd]);
    };
    expect(pImage2.rates).toHaveLength(24);
    // The page quotes cheaper tiers per thousand images.
    expect(priceOf({ prompt: 'a lamp' })).toEqual([['output', 0.004]]);
    expect(priceOf({ megapixels: 0.25, mode: 'cost' })).toEqual([
      ['output', 0.0005],
    ]);
    expect(priceOf({ megapixels: 8, mode: 'max' })).toEqual([
      ['output', 0.035],
    ]);
    expect(priceOf({ megapixels: 3 })).not.toEqual([['output', 0.004]]);
    expect(typeof priceOf({ megapixels: 3 })).toBe('string');
  });

  it('freezes Ideogram 4.5 when its source images are a nullable array defaulting to null', () => {
    const fixture = REPLICATE_VARIANT_FIXTURES['ideogram-ai/ideogram-4-5'];
    if (!fixture) throw new Error('Missing evidence ideogram-ai/ideogram-4-5');
    // The live 2026-10-15 schema, which the fixture predates.
    const result = mapReplicateBillingTiers(
      fixture.tiers,
      {
        ...fixture.inputProperties,
        images: {
          default: null,
          items: { format: 'uri', type: 'string' },
          nullable: true,
          title: 'Images',
          type: 'array',
        },
      },
      'ideogram-ai/ideogram-4-5',
    );
    if (result.status !== 'ok') throw new Error(result.reason);
    for (const [input, variant] of [
      [{ quality: 'medium' }, 'medium'],
      [
        { images: ['https://example.test/source.png'], quality: 'medium' },
        'medium-with-source-images',
      ],
    ] as const)
      expect(
        resolveVariantSelectors(result.variantRules ?? [], {
          input,
          kind: 'dispatch',
        }),
      ).toMatchObject({ selectors: { model_variant: variant }, status: 'ok' });
  });

  it('drops billing tiers no dispatched request can reach', () => {
    const tier = (
      criteria: Array<Record<string, unknown>>,
      price: string,
    ): Record<string, unknown> => ({
      criteria: criteria.map((criterion) => ({ type: 'equals', ...criterion })),
      prices: [{ metric: 'image_output_count', price, type: 'per-unit' }],
    });
    const resolution = (value: string | null) => ({
      subtype: value === null ? 'null' : 'string',
      title: 'target resolution',
      value,
    });
    const variant = (value: string | null) => ({
      subtype: value === null ? 'null' : 'string',
      title: 'model variant',
      value,
    });
    // Replicate billingConfig, 2026-10-15.
    const nanoBananaPro = mapReplicateBillingTiers(
      [
        tier([resolution('1K')], '$0.15'),
        tier([resolution('4K')], '$0.30'),
        tier([resolution('fallback')], '$0.035'),
      ],
      { resolution: { enum: ['1K', '2K', '4K'], type: 'string' } },
      'google/nano-banana-pro',
    );
    expect(nanoBananaPro).toMatchObject({
      rates: [
        { unitPriceUsd: 0.15, when: { resolution: '1K' } },
        { unitPriceUsd: 0.3, when: { resolution: '4K' } },
      ],
      status: 'ok',
    });
    const seedream = mapReplicateBillingTiers(
      [
        tier([variant(null), resolution('1K')], '$0.045'),
        tier([variant(null), resolution('2K')], '$0.09'),
        tier([variant('layer-small'), resolution(null)], '$0.0225'),
        tier([variant('layer-large'), resolution(null)], '$0.045'),
      ],
      {
        layer_decomposition: { default: false, type: 'boolean' },
        size: {
          default: '2K',
          enum: ['1K', '1.5K', '2K', 'auto'],
          type: 'string',
        },
      },
      'bytedance/seedream-5-pro',
    );
    expect(seedream).toMatchObject({
      rates: [
        { unitPriceUsd: 0.045, when: { resolution: '1K' } },
        { unitPriceUsd: 0.09, when: { resolution: '2K' } },
      ],
      selectorKeys: ['resolution'],
      status: 'ok',
    });
    // The same tiers on a model without the exclusion still fail closed.
    expect(
      mapReplicateBillingTiers(
        [tier([resolution('fallback')], '$0.035')],
        { resolution: { enum: ['1K', '2K', '4K'], type: 'string' } },
        'google/nano-banana-2',
      ),
    ).toMatchObject({ status: 'failed' });
  });

  it('skips the priceless own-key tier Replicate lists for Sora (2026-11-01)', () => {
    expect(mapped('openai/sora-2').rates).toEqual([
      expect.objectContaining({
        isPerOutput: true,
        unit: 'second',
        unitPriceUsd: 0.1,
        when: {},
      }),
    ]);
    const pro = mapped('openai/sora-2-pro');
    expect(
      pro.rates.map((rate) => [rate.when.model_variant, rate.unitPriceUsd]),
    ).toEqual([
      ['sora-2-pro-standard', 0.3],
      ['sora-2-pro-high', 0.5],
    ]);
    expect(pro.variantRules?.[0]?.derive).toMatchObject({
      field: 'resolution',
      kind: 'field',
      valueMap: {
        high: 'sora-2-pro-high',
        standard: 'sora-2-pro-standard',
      },
    });
  });
  it('still fails a model with a priceless tier that is not a declared own-key tier', () => {
    const fixture = REPLICATE_VARIANT_FIXTURES['openai/sora-2'];
    if (!fixture) throw new Error('Missing evidence openai/sora-2');
    expect(
      mapReplicateBillingTiers(
        fixture.tiers,
        fixture.inputProperties,
        'openai/not-sora',
      ),
    ).toEqual({ reason: 'billing_tier_without_price', status: 'failed' });
  });
  it('fails a single-variant model again once a second variant appears without a resolver', () => {
    const fixture = REPLICATE_VARIANT_FIXTURES['openai/sora-2'];
    if (!fixture) throw new Error('Missing evidence openai/sora-2');
    const [, priced] = fixture.tiers as Array<Record<string, unknown>>;
    const secondVariant = {
      ...priced,
      criteria: [
        {
          subtype: 'string',
          title: 'model variant',
          type: 'equals',
          value: 'sora-2-hd',
        },
      ],
    };
    expect(
      mapReplicateBillingTiers(
        [priced, secondVariant],
        fixture.inputProperties,
        'openai/sora-2',
      ),
    ).toEqual({
      reason: 'model variant needs a resolver entry',
      status: 'failed',
    });
  });

  it('prices FLUX 3 draft and continuation independently of audio', () => {
    const { rates, variantRules } = mapped('black-forest-labs/flux-3');
    expect(rates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          unit: 'second',
          unitPriceUsd: 0.17,
          when: { model_variant: 't2v_i2v', resolution: '720p' },
        }),
        expect.objectContaining({
          unit: 'second',
          unitPriceUsd: 0.06,
          when: { model_variant: 't2v_i2v_draft', resolution: '720p' },
        }),
        expect.objectContaining({
          unit: 'second',
          unitPriceUsd: 0.53,
          when: { model_variant: 'v2v', resolution: '1080p' },
        }),
        expect.objectContaining({
          unit: 'second',
          unitPriceUsd: 0.12,
          when: { model_variant: 'v2v_draft', resolution: '720p' },
        }),
      ]),
    );
    expect(variantRules?.[0]?.derive).toMatchObject({
      kind: 'composite',
      parts: [
        { field: 'start_video', mode: 'presence' },
        { field: 'draft', mode: 'value', default: false },
      ],
    });
  });
  it.each(Object.keys(REPLICATE_VARIANT_SELECTORS))(
    'maps all captured tiers for %s',
    (endpoint) => {
      const result = mapped(endpoint);
      const selectors = REPLICATE_VARIANT_SELECTORS[endpoint];
      expect(result.variantRules).toHaveLength(selectors?.length ?? 0);
      expect(
        result.variantRules?.map((rule) => rule.selectorKey).sort(),
      ).toEqual(selectors?.map((rule) => rule.selectorKey).sort());
      expect(result.rates.length).toBeGreaterThan(0);
    },
  );
  it('prices the video upscaler by tier, resolution and frame-rate band', () => {
    const endpoint = 'bytedance/video-upscaler';
    const upscaler = mapped(endpoint);
    expect(upscaler.selectorKeys).toEqual([
      'model_variant',
      'target_fps_band',
      'target_resolution',
    ]);
    expect(upscaler.rates).toHaveLength(16);
    // The checked-in sheet is exactly what the live tiers map to.
    const sheet = REVIEWED_RATE_SHEET_ENTRIES.find(
      (entry) => entry.endpoint === endpoint,
    );
    const normalized = (rates: readonly { when: object }[]) =>
      rates
        .map((rate) => ({
          ...rate,
          when: Object.fromEntries(Object.entries(rate.when).sort()),
        }))
        .sort((left, right) =>
          JSON.stringify(left.when).localeCompare(JSON.stringify(right.when)),
        );
    expect(normalized(sheet?.rates ?? [])).toEqual(normalized(upscaler.rates));
    expect(sheet?.variantRules).toEqual(upscaler.variantRules);
    // Dispatch supplies tier, fps and resolution; 24 and 30 fps share a band.
    const resolve = (targetFps: number) =>
      resolveVariantSelectors(upscaler.variantRules ?? [], {
        kind: 'dispatch',
        input: {
          processing_type: 'standard',
          target_fps: targetFps,
          target_resolution: '1080p',
        },
      });
    expect(resolve(30)).toMatchObject({
      status: 'ok',
      selectors: { model_variant: 'standard', target_fps_band: 'up-to-30' },
    });
    expect(resolve(24)).toMatchObject({
      selectors: { target_fps_band: 'up-to-30' },
    });
    expect(resolve(60)).toMatchObject({
      selectors: { target_fps_band: 'above-30' },
    });
    expect(resolve(120)).toMatchObject({
      selectors: { target_fps_band: 'above-30' },
    });
    expect(resolve(15)).toMatchObject({ status: 'unresolved' });
    expect(upscaler.rates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          unitPriceUsd: 0.006887,
          when: {
            model_variant: 'standard',
            target_fps_band: 'up-to-30',
            target_resolution: '1080p',
          },
        }),
        expect.objectContaining({
          unitPriceUsd: 0.013773,
          when: {
            model_variant: 'standard',
            target_fps_band: 'above-30',
            target_resolution: '1080p',
          },
        }),
      ]),
    );
  });
  describe('Kling 4.0 Flash page that names a target resolution on every tier', () => {
    const endpoint = 'kwaivgi/kling-v4-flash';
    const tier = (variant: string, resolution: string, price: string) => ({
      criteria: [
        {
          description: variant,
          subtype: 'string',
          title: 'model variant',
          type: 'equals',
          value: variant,
        },
        {
          description: resolution,
          subtype: 'string',
          title: 'target resolution',
          type: 'equals',
          value: resolution,
        },
      ],
      prices: [
        {
          metric: 'video_output_duration_seconds',
          price,
          type: 'per-unit',
        },
      ],
    });
    const fixture = REPLICATE_VARIANT_FIXTURES[endpoint];
    if (!fixture) throw new Error(`Missing evidence ${endpoint}`);

    it('maps the live page to the reviewed rates; Flash has no resolution input', () => {
      const result = mapReplicateBillingTiers(
        [
          tier('no-video-input', '720p', '$0.094'),
          tier('video-input', '720p', '$0.063'),
        ],
        fixture.inputProperties,
        endpoint,
      );
      expect(result).toMatchObject({
        status: 'ok',
        rates: [
          { unitPriceUsd: 0.094, when: { model_variant: 'no-video-input' } },
          { unitPriceUsd: 0.063, when: { model_variant: 'video-input' } },
        ],
      });
    });

    it('still fails when the page prices a second resolution Flash cannot select', () => {
      expect(
        mapReplicateBillingTiers(
          [
            tier('no-video-input', '720p', '$0.094'),
            tier('no-video-input', '1080p', '$0.14'),
          ],
          fixture.inputProperties,
          endpoint,
        ),
      ).toMatchObject({ status: 'failed' });
    });
  });

  it('maps one-sided range criteria only through a resolver entry', () => {
    const endpoint = 'bytedance/video-upscaler';
    const fixture = REPLICATE_VARIANT_FIXTURES[endpoint];
    if (!fixture) throw new Error('missing fixture');
    const tier = (
      range: Record<string, unknown>,
      title = 'target frames per second',
    ) => [
      {
        criteria: [{ ...range, title, type: 'range' }],
        prices: [
          {
            metric: 'video_output_duration_seconds',
            price: '$0.01',
            type: 'per-unit',
          },
        ],
      },
    ];
    const below = { subtype: 'open-closed', value: [null, 30] };
    const above = { subtype: 'open', value: [30, null] };
    expect(
      mapReplicateBillingTiers(
        [...tier(below), ...tier(above)],
        fixture.inputProperties,
        endpoint,
      ),
    ).toMatchObject({
      status: 'ok',
      rates: [
        { when: { target_fps_band: 'up-to-30' } },
        { when: { target_fps_band: 'above-30' } },
      ],
    });
    // A band outside the reviewed domain, or a shape with no label, fails.
    for (const range of [
      { subtype: 'open-closed', value: [null, 60] },
      { subtype: 'open', value: [60, null] },
      { subtype: 'closed', value: [24, 60] },
      { subtype: 'open', value: [null, 30] },
      { subtype: 'open-closed', value: [null, null] },
      { subtype: 'open-closed', value: 30 },
    ])
      expect(
        mapReplicateBillingTiers(
          tier(range),
          fixture.inputProperties,
          endpoint,
        ),
      ).toMatchObject({ status: 'failed' });
    // A range never reads as the value of an input that shares its title.
    expect(
      mapReplicateBillingTiers(
        tier(below, 'target fps'),
        fixture.inputProperties,
        endpoint,
      ),
    ).toEqual({
      reason: 'unmapped_criterion:target fps',
      status: 'failed',
    });
    expect(
      mapReplicateBillingTiers(tier(below), fixture.inputProperties),
    ).toEqual({
      reason: 'unmapped_criterion:target frames per second',
      status: 'failed',
    });
  });
  it('keeps Seedance resolution direct while Pixverse derives it from quality', () => {
    expect(mapped('bytedance/seedance-2.5').selectorKeys).toEqual([
      'model_variant',
      'resolution',
    ]);
    expect(mapped('pixverse/pixverse-v6').selectorKeys).toEqual([
      'target_resolution',
      'with_audio',
    ]);
  });
  it('fails closed for an unknown endpoint, tier label or changed schema', () => {
    const fixture = REPLICATE_VARIANT_FIXTURES['openai/gpt-image-2'];
    if (!fixture) throw new Error('missing fixture');
    // No checked-in entry: the one input field that holds every tier value
    // selects the variant, so the model prices the same as its hand entry.
    expect(
      mapReplicateBillingTiers(
        fixture.tiers,
        fixture.inputProperties,
        'unknown/model',
      ),
    ).toEqual(
      mapReplicateBillingTiers(
        fixture.tiers,
        fixture.inputProperties,
        'openai/gpt-image-2',
      ),
    );
    const tiers = [
      {
        criteria: [
          { title: 'model variant', subtype: 'string', value: 'future' },
        ],
        prices: [{ metric: 'image_output_count', price: '$1' }],
      },
    ];
    expect(
      mapReplicateBillingTiers(
        tiers,
        fixture.inputProperties,
        'openai/gpt-image-2',
      ),
    ).toEqual({
      status: 'failed',
      reason: 'model variant needs a resolver entry',
    });
    expect(
      mapReplicateBillingTiers(
        fixture.tiers,
        { quality: { type: 'boolean' } },
        'openai/gpt-image-2',
      ),
    ).toMatchObject({
      status: 'failed',
      reason: 'Resolver field quality does not match the provider input schema',
    });
  });
  it('rejects invalid criterion subtypes and unchanged unsupported metrics', () => {
    const fixture = REPLICATE_VARIANT_FIXTURES['openai/gpt-image-2'];
    if (!fixture) throw new Error('missing fixture');
    expect(
      mapReplicateBillingTiers(
        [
          {
            criteria: [
              { title: 'model variant', subtype: 'number', value: 'medium' },
            ],
            prices: [{ metric: 'image_output_count', price: '$1' }],
          },
        ],
        fixture.inputProperties,
        'openai/gpt-image-2',
      ),
    ).toMatchObject({
      status: 'failed',
      reason: 'unsupported_criterion_value:model_variant',
    });
    expect(
      mapReplicateBillingTiers(
        [{ criteria: [], prices: [{ metric: 'gpu_seconds', price: '$1' }] }],
        fixture.inputProperties,
        'openai/gpt-image-2',
      ),
    ).toEqual({ status: 'failed', reason: 'unmapped_metric:gpu_seconds' });
  });
});

describe('variant admission and frozen completion', () => {
  it.each([
    {
      endpoint: 'google/veo-3.1',
      input: { generate_audio: true },
      duration: 8,
      cost: 0.4 * 8,
      selectors: undefined,
    },
    {
      endpoint: 'openai/gpt-image-2',
      input: { quality: 'medium' },
      duration: undefined,
      cost: 0.047,
      selectors: undefined,
    },
    {
      endpoint: 'bytedance/seedance-2.5',
      input: {
        reference_videos: ['https://example.test/reference.mp4'],
        resolution: '720p',
      },
      duration: 5,
      cost: 0.9676 * 5,
      selectors: { resolution: '720p' },
    },
  ])('prices the exact issue sample for $endpoint', (sample) => {
    const model = profile(sample.endpoint);
    const request: ModelBillableQuoteRequest = {
      modelKey: model.key,
      provider: model.provider,
      ...(sample.duration ? { duration: sample.duration } : {}),
      ...(sample.selectors ? { selectors: sample.selectors } : {}),
    };
    const quote = quoteModelBillablePricing(model, request, 3.33, date, {
      kind: 'dispatch',
      input: {
        ...sample.input,
        prompt: 'private prompt',
        api_key: 'private credential',
      },
    });
    expect(quote).toMatchObject({
      status: 'priced',
      snapshot: {
        credits: applyMargin(sample.cost, 3.33),
        providerCostUsd: sample.cost,
      },
    });
    if (quote.status !== 'priced') throw new Error(quote.reason);
    expect(JSON.stringify(quote.snapshot)).not.toContain('private');
    expect(JSON.stringify(quote.snapshot)).not.toContain('reference.mp4');
    expect(
      quoteModelBillableCompletion(quote.snapshot, {
        completedOutputs: 1,
        successfulRequests: 1,
      }),
    ).toEqual({
      status: 'priced',
      credits: quote.snapshot.credits,
      billableProviderCostUsd: quote.snapshot.providerCostUsd,
    });
  });
  it('requires dispatch evidence and rejects canonical selector disagreements', () => {
    const model = profile('openai/gpt-image-2');
    const request = {
      modelKey: model.key,
      provider: model.provider,
      selectors: { model_variant: 'high' },
    };
    expect(quoteModelBillablePricing(model, request, 3.33, date)).toEqual({
      status: 'unresolved',
      reason: 'Variant pricing requires dispatched provider input',
    });
    expect(
      quoteModelBillablePricing(model, request, 3.33, date, {
        kind: 'dispatch',
        input: { quality: 'low' },
      }),
    ).toEqual({
      status: 'unresolved',
      reason: 'Selected model_variant disagrees with the dispatched quality',
    });
  });
  it('prices verified auto defaults without guessing a variant from caller selectors', () => {
    const model = profile('openai/gpt-image-2');
    expect(
      quoteModelBillablePricing(
        model,
        { modelKey: model.key, provider: model.provider },
        3.33,
        date,
        { kind: 'dispatch', input: {} },
      ),
    ).toMatchObject({
      status: 'priced',
      snapshot: {
        providerCostUsd: 0.128,
        quantities: { selectors: { model_variant: 'auto' } },
      },
    });
    expect(
      resolveVariantSelectors(
        rules(),
        { kind: 'dispatch', input: {} },
        { model_variant: 'low' },
      ).status,
    ).toBe('unresolved');
  });
  it.each([undefined, []])(
    'treats missing and empty reference arrays as absent',
    (reference_videos) => {
      expect(
        resolveVariantSelectors(rules('bytedance/seedance-2.5'), {
          kind: 'dispatch',
          input: { reference_videos },
        }),
      ).toMatchObject({
        status: 'ok',
        selectors: { model_variant: 'non_video_in' },
      });
    },
  );
  it.each([null, '', [''], ['ok', 1], 1, {}])(
    'rejects malformed reference presence %j',
    (reference_videos) => {
      expect(
        resolveVariantSelectors(rules('bytedance/seedance-2.5'), {
          kind: 'dispatch',
          input: { reference_videos },
        }).status,
      ).toBe('unresolved');
    },
  );
  it('rejects presence disagreement and string false for a boolean driver', () => {
    expect(
      resolveVariantSelectors(
        rules('bytedance/seedance-2.5'),
        { kind: 'dispatch', input: {} },
        { model_variant: 'video_in' },
      ).status,
    ).toBe('unresolved');
    expect(
      resolveVariantSelectors(rules('google/veo-3.1'), {
        kind: 'dispatch',
        input: { generate_audio: 'false' },
      }).status,
    ).toBe('unresolved');
    expect(
      resolveVariantSelectors(rules('google/veo-3.1'), {
        kind: 'dispatch',
        input: { generate_audio: false },
      }),
    ).toMatchObject({
      status: 'ok',
      selectors: { model_variant: 'without_audio' },
    });
  });
  it('enumerates composite variants and rejects unsupported combinations', () => {
    expect(
      resolveVariantSelectors(rules('ideogram-ai/ideogram-4-5'), {
        kind: 'dispatch',
        input: { quality: 'high', images: ['image'] },
      }),
    ).toMatchObject({
      status: 'ok',
      selectors: { model_variant: 'high-with-source-images' },
    });
    expect(
      resolveVariantSelectors(rules('ideogram-ai/ideogram-4-5'), {
        kind: 'dispatch',
        input: { quality: 'very_low' },
      }).status,
    ).toBe('unresolved');
    expect(
      resolveVariantSelectors(rules('kwaivgi/kling-o1'), {
        kind: 'dispatch',
        input: { mode: 'std', reference_video: 'video' },
      }),
    ).toMatchObject({
      status: 'ok',
      selectors: { model_variant: 'std-with-video-input' },
    });
    expect(
      resolveVariantSelectors(rules('kwaivgi/kling-o1'), {
        kind: 'dispatch',
        input: { reference_video: '' },
      }).status,
    ).toBe('unresolved');
  });
  it('replays detached frozen metadata despite later catalog/default edits', () => {
    const model = profile('openai/gpt-image-2');
    const quote = quoteModelBillablePricing(
      model,
      { modelKey: model.key, provider: model.provider },
      3.33,
      date,
      { kind: 'dispatch', input: { quality: 'medium' } },
    );
    if (quote.status !== 'priced') throw new Error(quote.reason);
    const rule = model.reviewedPricing?.variantRules?.[0];
    if (rule?.derive.kind === 'field') {
      rule.derive.default = 'low';
      rule.derive.valueMap.medium = 'low';
    }
    expect(
      quoteModelBillableCompletion(quote.snapshot, {
        completedOutputs: 1,
        successfulRequests: 1,
      }),
    ).toMatchObject({ status: 'priced', credits: applyMargin(0.047, 3.33) });
    expect(
      resolveVariantSelectors(
        quote.snapshot.pricingProfile.reviewedPricing?.variantRules ?? [],
        { kind: 'frozen' },
        {},
      ).status,
    ).toBe('unresolved');
  });
});

describe('rule metadata identity and strict validation', () => {
  it('keeps legacy/rate drift hashes but adds frozen metadata to sheet version identity', () => {
    const result = mapped('openai/gpt-image-2');
    expect(hashReviewedRateSheetEntry({ rates: result.rates })).toBe(
      hashReviewedProviderRates(result.rates),
    );
    expect(hashReviewedRateSheetEntry(result)).not.toBe(
      hashReviewedProviderRates(result.rates),
    );
    expect(
      hashReviewedRateSheetEntry({
        ...result,
        rates: [...result.rates].reverse(),
      }),
    ).toBe(hashReviewedRateSheetEntry(result));
    const changed = structuredClone(result);
    const rule = changed.variantRules?.[0];
    if (rule?.derive.kind === 'field') rule.derive.default = 'high';
    expect(hashReviewedProviderRates(changed.rates)).toBe(
      hashReviewedProviderRates(result.rates),
    );
    expect(hashReviewedRateSheetEntry(changed)).not.toBe(
      hashReviewedRateSheetEntry(result),
    );
  });
  it.each([
    [],
    [{}],
    null,
    [{ selectorKey: 'model_variant', derive: { kind: 'unknown' } }],
  ])('rejects malformed rules %j', (value) =>
    expect(parseReviewedVariantRules(value)).toBeNull(),
  );
  it('rejects extra fields, duplicate keys, malformed defaults and composite ambiguity', () => {
    const original = rules();
    expect(parseReviewedVariantRules([original[0], original[0]])).toBeNull();
    expect(
      parseReviewedVariantRules([{ ...original[0], api_key: 'forbidden' }]),
    ).toBeNull();
    const invalid = structuredClone(original);
    if (invalid[0]?.derive.kind === 'field')
      invalid[0].derive.default = 'unpriced';
    expect(parseReviewedVariantRules(invalid)).toBeNull();
    const composite = rules('kwaivgi/kling-o1');
    if (composite[0]?.derive.kind === 'composite') {
      const first = composite[0].derive.cases[0];
      if (first) composite[0].derive.cases.push(first);
    }
    expect(parseReviewedVariantRules(composite)).toBeNull();
  });
});
