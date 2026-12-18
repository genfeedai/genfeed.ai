import type {
  IFalEstimateComponent,
  IFalEstimateItem,
  IFalPriceEstimate,
} from '@workers/interfaces/model-discovery.interface';
import {
  type FalPriceEstimator,
  observeFalEstimatePricing,
} from '@workers/services/fal-estimate-pricing.util';

const now = new Date('2026-12-18T07:00:00.000Z');

const kling = {
  endpoint: 'fal-ai/kling-video/v3/pro/text-to-video',
  properties: {
    duration: { enum: ['3', '5', '15'], type: 'string' },
    generate_audio: { type: 'boolean' },
    prompt: { type: 'string' },
  },
  required: ['prompt'],
  selectorKeys: ['generate_audio'],
};
const seedance = {
  endpoint: 'bytedance/seedance-2.6/text-to-video',
  properties: {
    aspect_ratio: { enum: ['auto', '16:9', '1:1'], type: 'string' },
    duration: { enum: ['auto', '4', '5', '30'], type: 'string' },
    prompt: { type: 'string' },
    resolution: { enum: ['720p', '4k'], type: 'string' },
  },
  required: ['prompt'],
  selectorKeys: ['resolution'],
};

function seconds(input: Record<string, unknown>): number {
  return Number.parseFloat(String(input.duration));
}

function perSecond(
  { input }: IFalEstimateItem,
  overrides: Partial<IFalEstimateComponent> = {},
): IFalEstimateComponent {
  return {
    billing_unit: { kind: 'unit', name: 'second' },
    dimensions: [
      ['audio', String(input.generate_audio)],
      ['custom_voice', 'false'],
    ],
    metric: 'video_seconds',
    quantity: String(seconds(input)),
    rate: input.generate_audio ? '0.168' : '0.112',
    ...overrides,
  };
}

/** 16:9 and 1:1 token counts as fal's estimate endpoint returns them. */
function perToken({ input }: IFalEstimateItem): IFalEstimateComponent {
  const pixels = input.resolution === '4k' ? 3840 * 2160 : 1280 * 720;
  return {
    billing_unit: { kind: 'unit', name: 'token' },
    dimensions: [
      ['resolution', String(input.resolution).toUpperCase()],
      ['input_video', 'false'],
    ],
    metric: 'video_tokens',
    quantity: String(Math.floor((pixels * (seconds(input) * 24 + 1)) / 1024)),
    rate: input.resolution === '4k' ? '0.00001' : '0.0000226',
  };
}

function answer(
  components: (item: IFalEstimateItem) => IFalEstimateComponent[],
  extra: Partial<NonNullable<IFalPriceEstimate['per_request']>> = {},
) {
  return vi.fn<FalPriceEstimator>((items) =>
    Promise.resolve(
      items.map((item, index) => ({
        endpoint_id: item.endpoint_id,
        error: null,
        index,
        per_request: { components: components(item), ...extra },
        status: 'complete',
      })),
    ),
  );
}

describe('observeFalEstimatePricing', () => {
  it('reads one per-second rate for each audio option', async () => {
    const result = await observeFalEstimatePricing(
      kling,
      answer((item) => [perSecond(item)]),
      now,
    );

    expect(result).toMatchObject({
      pricing: {
        currency: 'USD',
        source: 'fal-pricing-estimate',
        sourceUrl:
          'https://fal.ai/models/fal-ai/kling-video/v3/pro/text-to-video',
        verifiedAt: now.toISOString(),
      },
      status: 'ok',
    });
    if (result.status !== 'ok') throw new Error(result.reason);
    expect(result.pricing.rates).toHaveLength(2);
    expect(result.pricing.rates).toEqual(
      expect.arrayContaining(
        [
          [true, 0.168],
          [false, 0.112],
        ].map(([generate_audio, unitPriceUsd]) => ({
          component: 'output',
          isPerOutput: true,
          unit: 'second',
          unitPriceUsd,
          when: { generate_audio },
        })),
      ),
    );
  });

  it('reads Seedance token rates and checks every shape it can be asked for', async () => {
    const estimate = answer((item) => [perToken(item)]);

    const result = await observeFalEstimatePricing(seedance, estimate, now);

    if (result.status !== 'ok') throw new Error(result.reason);
    expect(result.pricing.rates).toEqual([
      {
        component: 'output',
        isPerOutput: true,
        unit: 'video-token',
        unitPriceUsd: 0.0000226,
        when: { resolution: '720p' },
      },
      {
        component: 'output',
        isPerOutput: true,
        unit: 'video-token',
        unitPriceUsd: 0.00001,
        when: { resolution: '4k' },
      },
    ]);
    const asked = estimate.mock.calls.flatMap(([items]) =>
      items.map(({ input }) => input),
    );
    expect(asked).toHaveLength(12);
    expect(new Set(asked.map(({ duration }) => duration))).toEqual(
      new Set(['4', '30']),
    );
  });

  it('asks once when fal has no estimate for the endpoint', async () => {
    const estimate = vi.fn<FalPriceEstimator>((items) =>
      Promise.resolve(
        items.map((item, index) => ({
          endpoint_id: item.endpoint_id,
          error: { type: 'not_supported' },
          index,
          per_request: null,
          status: 'failed',
        })),
      ),
    );

    await expect(
      observeFalEstimatePricing(kling, estimate, now),
    ).resolves.toEqual({
      isUnsupported: true,
      reason: 'estimate_not_supported',
      status: 'failed',
    });
    expect(estimate.mock.calls.flatMap(([items]) => items)).toHaveLength(1);
  });

  it.each([
    [
      'a charge that rises with length',
      'estimate_rate_varies_within_selectors',
      answer((item) => [
        perSecond(item, { rate: seconds(item.input) > 5 ? '0.2' : '0.1' }),
      ]),
    ],
    [
      'more than one charge',
      'estimate_has_several_charges',
      answer((item) => [perSecond(item), perSecond(item)]),
    ],
    [
      'a minimum charge',
      'estimate_has_minimum_charge',
      answer((item) => [perSecond(item)], { minimum: '1' }),
    ],
    [
      'a unit our quotes do not bill',
      'unsupported_estimate_metric:megapixels',
      answer((item) => [
        perSecond(item, {
          billing_unit: { kind: 'unit', name: 'megapixel' },
          metric: 'megapixels',
        }),
      ]),
    ],
    [
      'seconds other than the requested ones',
      'estimate_quantity_mismatch',
      answer((item) => [perSecond(item, { quantity: '99' })]),
    ],
    [
      'a failed request',
      'estimate_request_failed',
      vi.fn<FalPriceEstimator>().mockRejectedValue(new Error('503')),
    ],
  ])('refuses %s', async (_case, reason, estimate) => {
    await expect(
      observeFalEstimatePricing(kling, estimate, now),
    ).resolves.toMatchObject({ reason, status: 'failed' });
  });

  it('refuses a price that depends on an input the estimate left out', async () => {
    await expect(
      observeFalEstimatePricing(
        {
          ...seedance,
          properties: {
            ...seedance.properties,
            video_urls: { items: { type: 'string' }, type: 'array' },
          },
        },
        answer((item) => [perToken(item)]),
        now,
      ),
    ).resolves.toMatchObject({
      reason: 'estimate_dimension_unmapped:input_video',
      status: 'failed',
    });
  });

  it('refuses token counts our own sizes do not cover', async () => {
    await expect(
      observeFalEstimatePricing(
        seedance,
        answer((item) => [{ ...perToken(item), quantity: '9999999' }]),
        now,
      ),
    ).resolves.toMatchObject({
      reason: 'estimate_token_quantity_mismatch',
      status: 'failed',
    });
  });
});
