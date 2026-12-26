import { describe, expect, it } from 'vitest';
import {
  extractReplicateBillingNotice,
  extractReplicateBillingTiers,
  mapReplicateBillingTiers,
  observeReplicateBilling,
} from './replicate-billing-tiers';
import {
  HAILUO_2_3_FAST_BILLING_TIERS,
  HAILUO_2_3_FAST_INPUT_PROPERTIES,
  HAILUO_2_3_FAST_PAGE_HTML,
} from './replicate-billing-tiers.fixture';
import { REVIEWED_RATE_SHEET_ENTRIES } from './reviewed-rate-sheet.data';

describe('extractReplicateBillingTiers', () => {
  it('reads billingConfig.current_tiers out of the page props script', () => {
    expect(extractReplicateBillingTiers(HAILUO_2_3_FAST_PAGE_HTML)).toEqual(
      HAILUO_2_3_FAST_BILLING_TIERS,
    );
  });

  it('returns null when the page carries no billing config', () => {
    expect(
      extractReplicateBillingTiers(
        '<script type="application/json">{"user":null}</script>',
      ),
    ).toBeNull();
    expect(extractReplicateBillingTiers('<html></html>')).toBeNull();
  });
});

function pageWithBilling(
  description: string | null,
  tierDescription: string | null = null,
): string {
  const props = {
    props: {
      model: {
        billingConfig: {
          current_description: description,
          current_tiers: [
            {
              criteria: [],
              description: tierDescription,
              prices: [
                {
                  metric: 'video_output_duration_seconds',
                  price: '$0.03',
                  type: 'per-unit',
                },
              ],
            },
          ],
        },
      },
    },
  };
  return `<script type="application/json">${JSON.stringify(props)}</script>`;
}

describe('observeReplicateBilling', () => {
  const url = 'https://replicate.com/minimax/h3-highspeed';

  it('refuses the rates of a page that states a temporary discount', () => {
    const html = pageWithBilling(
      '<p>MiniMax H3 Highspeed video generation at 768P. 50% off list price through December 31, 2026.</p>',
    );
    expect(extractReplicateBillingNotice(html)).toContain('50% off list price');
    expect(observeReplicateBilling(html, url)).toEqual({
      reason: 'promotional_price',
      status: 'unavailable',
    });
  });

  it.each([
    'Anthropic Sonnet 4.6 launch pricing: $3/M input, $15/M output.',
    'quiverai/arrow-1.1: pass-through of Quiver 20 credits per generation at $0.01/credit.',
    null,
  ])('reads the rates of a page whose note is %s', (description) => {
    const observed = observeReplicateBilling(pageWithBilling(description), url);
    expect(observed.status).toBe('ok');
  });

  it('refuses rates whose discount is stated only on the tier', () => {
    // kwaivgi/kling-v4-image, 2026-12-17: the page-level description is null.
    const html = pageWithBilling(null, '70% off through December 31');
    expect(observeReplicateBilling(html, url)).toEqual({
      reason: 'promotional_price',
      status: 'unavailable',
    });
  });

  it('reads the rates of a tier whose description is a normal price note', () => {
    const html = pageWithBilling(null, 'or 100 megapixels for $1');
    expect(observeReplicateBilling(html, url).status).toBe('ok');
  });

  it('reports a page without billing config as unavailable', () => {
    expect(observeReplicateBilling('<html></html>', url)).toEqual({
      reason: 'no_billing_config',
      status: 'unavailable',
    });
  });
});

describe('mapReplicateBillingTiers', () => {
  it('maps the hailuo-2.3-fast tiers to per-variant output rates', () => {
    const tiers = extractReplicateBillingTiers(HAILUO_2_3_FAST_PAGE_HTML) ?? [];
    expect(
      mapReplicateBillingTiers(tiers, HAILUO_2_3_FAST_INPUT_PROPERTIES),
    ).toEqual({
      rates: [
        {
          component: 'output',
          unit: 'output',
          unitPriceUsd: 0.19,
          when: { resolution: '768p', duration: 6 },
        },
        {
          component: 'output',
          unit: 'output',
          unitPriceUsd: 0.32,
          when: { resolution: '768p', duration: 10 },
        },
        {
          component: 'output',
          unit: 'output',
          unitPriceUsd: 0.33,
          when: { resolution: '1080p', duration: 6 },
        },
      ],
      selectorKeys: ['duration', 'resolution'],
      status: 'ok',
    });
  });

  it('fails the whole model on a criterion that maps to no input field', () => {
    const tiers = [
      {
        criteria: [
          {
            subtype: 'string',
            title: 'camera motion',
            type: 'equals',
            value: 'pan',
          },
        ],
        prices: [
          { metric: 'video_output_count', price: '$0.20', type: 'per-unit' },
        ],
      },
    ];
    expect(
      mapReplicateBillingTiers(tiers, HAILUO_2_3_FAST_INPUT_PROPERTIES),
    ).toEqual({ reason: 'unmapped_criterion:camera motion', status: 'failed' });
  });

  it('fails on an unmapped metric, a non-equals criterion or a value outside the schema', () => {
    const properties = HAILUO_2_3_FAST_INPUT_PROPERTIES;
    expect(
      mapReplicateBillingTiers(
        [{ criteria: [], prices: [{ metric: 'gpu_hours', price: '$1.00' }] }],
        properties,
      ),
    ).toEqual({ reason: 'unmapped_metric:gpu_hours', status: 'failed' });
    // Metric names are an exact allowlist: GPU time and look-alike names fail.
    for (const metric of [
      'gpu_seconds',
      'run_time',
      'input_token_count',
      'video_input_seconds',
      'image_input_megapixels',
      'toString',
    ])
      expect(
        mapReplicateBillingTiers(
          [{ criteria: [], prices: [{ metric, price: '$1.00' }] }],
          properties,
        ),
      ).toEqual({ reason: `unmapped_metric:${metric}`, status: 'failed' });
    expect(
      mapReplicateBillingTiers(
        [
          {
            criteria: [
              { title: 'target resolution', type: 'range', value: '768P' },
            ],
            prices: [{ metric: 'video_output_count', price: '$0.19' }],
          },
        ],
        properties,
      ),
    ).toEqual({ reason: 'unsupported_criterion_type:range', status: 'failed' });
    expect(
      mapReplicateBillingTiers(
        [
          {
            criteria: [
              { subtype: 'string', title: 'target resolution', value: '4K' },
            ],
            prices: [{ metric: 'video_output_count', price: '$0.19' }],
          },
        ],
        properties,
      ),
    ).toEqual({
      reason: 'value_not_in_schema:resolution=4K',
      status: 'failed',
    });
  });

  it('maps a generic output count to a per-output rate (hyper3d/rodin)', () => {
    expect(
      mapReplicateBillingTiers(
        [
          {
            criteria: [],
            prices: [
              {
                metric: 'generic_output_count',
                price: '$0.40',
                title: 'per output',
                type: 'per-unit',
              },
            ],
          },
        ],
        {},
      ),
    ).toEqual({
      rates: [
        {
          component: 'output',
          unit: 'output',
          unitPriceUsd: 0.4,
          when: {},
        },
      ],
      selectorKeys: [],
      status: 'ok',
    });
  });

  it('adds a reference video rate when the tier bills reference video input at the output price', () => {
    expect(
      mapReplicateBillingTiers(
        [
          {
            criteria: [
              {
                subtype: 'string',
                title: 'target resolution',
                type: 'equals',
                value: '768P',
              },
            ],
            description:
              '768P. Per second of output video and of reference video input',
            prices: [
              {
                metric: 'video_output_duration_seconds',
                price: '$0.08',
                title: 'per second of output video',
                type: 'per-unit',
              },
            ],
          },
        ],
        { resolution: { enum: ['768P', '2K'], type: 'string' } },
      ),
    ).toMatchObject({
      rates: [
        {
          component: 'output',
          isPerOutput: true,
          unit: 'second',
          unitPriceUsd: 0.08,
          when: { resolution: '768P' },
        },
        {
          component: 'input-second',
          unit: 'input-second',
          unitPriceUsd: 0.08,
          when: { resolution: '768P' },
        },
      ],
      status: 'ok',
    });
  });

  it('adds no reference video rate when the tier does not say it bills reference video', () => {
    const mapped = mapReplicateBillingTiers(
      [
        {
          criteria: [],
          description: '768P output',
          prices: [
            {
              metric: 'video_output_duration_seconds',
              price: '$0.08',
              title: 'per second of output video',
              type: 'per-unit',
            },
          ],
        },
      ],
      {},
    );
    expect(mapped.status === 'ok' ? mapped.rates : []).toHaveLength(1);
  });

  it('maps flat per-run prices to one request rate beside the per-unit ones', () => {
    expect(
      mapReplicateBillingTiers(
        [
          {
            criteria: [],
            prices: [
              { metric: 'run_count', price: '$0.015', type: 'fixed' },
              {
                metric: 'image_input_megapixel_count',
                price: '$0.015',
                title: 'per input image megapixel',
                type: 'per-unit',
              },
              {
                metric: 'image_output_megapixel_count',
                price: '$0.015',
                title: 'per output image megapixel',
                type: 'per-unit',
              },
            ],
          },
        ],
        {},
      ),
    ).toEqual({
      rates: [
        {
          component: 'request',
          unit: 'request',
          unitPriceUsd: 0.015,
          when: {},
        },
        {
          component: 'input-megapixel',
          unit: 'input-megapixel',
          unitPriceUsd: 0.015,
          when: {},
        },
        {
          component: 'output',
          isPerOutput: true,
          unit: 'megapixel',
          unitPriceUsd: 0.015,
          when: {},
        },
      ],
      selectorKeys: [],
      status: 'ok',
    });
    // `fixed` is only a per-run price; any other metric must still be per-unit.
    expect(
      mapReplicateBillingTiers(
        [
          {
            criteria: [],
            prices: [
              { metric: 'video_output_count', price: '$1', type: 'fixed' },
            ],
          },
        ],
        {},
      ),
    ).toEqual({
      reason: 'unsupported_price_type:fixed',
      status: 'failed',
    });
  });

  it('maps per-character and per-audio-second prices', () => {
    expect(
      mapReplicateBillingTiers(
        [
          {
            criteria: [],
            prices: [
              {
                metric: 'character_input_count',
                price: '$0.02',
                title: 'per thousand input characters',
                type: 'per-unit',
              },
            ],
          },
        ],
        {},
      ),
    ).toMatchObject({
      rates: [
        {
          component: 'character',
          unit: 'character',
          unitPriceUsd: 0.00002,
          when: {},
        },
      ],
      status: 'ok',
    });
    expect(
      mapReplicateBillingTiers(
        [
          {
            criteria: [],
            prices: [
              {
                metric: 'audio_output_duration_seconds',
                price: '$2',
                title: 'per thousand seconds of output audio',
                type: 'per-unit',
              },
            ],
          },
        ],
        {},
      ),
    ).toMatchObject({
      rates: [
        {
          component: 'output',
          isPerOutput: true,
          unit: 'second',
          unitPriceUsd: 0.002,
          when: {},
        },
      ],
      status: 'ok',
    });
  });

  it('fails on an unreadable or zero price rather than guessing', () => {
    expect(
      mapReplicateBillingTiers(
        [
          {
            criteria: [],
            prices: [{ metric: 'video_output_count', price: 'free' }],
          },
        ],
        HAILUO_2_3_FAST_INPUT_PROPERTIES,
      ),
    ).toEqual({ reason: 'invalid_price:video_output_count', status: 'failed' });
  });

  it('maps per-second and per-million-token prices to per-unit rates', () => {
    expect(
      mapReplicateBillingTiers(
        [
          {
            criteria: [],
            prices: [
              {
                metric: 'token_input_count',
                price: '$3.00',
                title: 'per million input tokens',
                type: 'per-million',
              },
              {
                metric: 'token_output_count',
                price: '$15.00',
                title: 'per million output tokens',
                type: 'per-million',
              },
              { metric: 'video_output_duration_seconds', price: '$0.05' },
            ],
          },
        ],
        {},
      ),
    ).toMatchObject({
      rates: [
        { unit: 'input-token', unitPriceUsd: 0.000003 },
        { unit: 'output-token', unitPriceUsd: 0.000015 },
        { isPerOutput: true, unit: 'second', unitPriceUsd: 0.05 },
      ],
      status: 'ok',
    });
  });

  it('normalizes live thousand-image and thousand-megapixel list prices', () => {
    expect(
      mapReplicateBillingTiers(
        [
          {
            criteria: [],
            prices: [
              {
                metric: 'image_output_count',
                price: '$3',
                title: 'per thousand output images',
                type: 'per-unit',
              },
            ],
          },
        ],
        {},
      ),
    ).toMatchObject({
      status: 'ok',
      rates: [{ unit: 'output', unitPriceUsd: 0.003 }],
    });
    const result = mapReplicateBillingTiers(
      [
        {
          criteria: [],
          prices: [
            {
              metric: 'image_input_megapixel_count',
              price: '$9',
              title: 'per thousand input image megapixels',
              type: 'per-unit',
            },
            {
              metric: 'image_output_megapixel_count',
              price: '$9',
              title: 'per thousand output image megapixels',
              type: 'per-unit',
            },
          ],
        },
      ],
      {},
    );
    expect(result).toMatchObject({
      status: 'ok',
      rates: [
        { unit: 'input-megapixel', unitPriceUsd: 0.009 },
        { unit: 'megapixel', unitPriceUsd: 0.009, isPerOutput: true },
      ],
    });
  });

  it('rejects conflicting scales and normalizes explicit numeric batches', () => {
    const map = (title: string, type: string) =>
      mapReplicateBillingTiers(
        [
          {
            criteria: [],
            prices: [
              { metric: 'image_output_count', price: '$3', title, type },
            ],
          },
        ],
        {},
      );
    expect(map('per 1,000 output images', 'per-unit')).toMatchObject({
      status: 'ok',
      rates: [{ unitPriceUsd: 0.003 }],
    });
    expect(map('per thousand output images', 'per-million')).toMatchObject({
      status: 'failed',
    });
    expect(map('per 0 output images', 'per-unit')).toEqual({
      status: 'failed',
      reason: 'unmapped_price_scale:image_output_count',
    });
  });

  it('maps the exact live metric names, including input megapixels', () => {
    expect(
      mapReplicateBillingTiers(
        [
          {
            criteria: [],
            prices: [
              { metric: 'image_output_megapixel_count', price: '$0.012' },
              { metric: 'image_input_megapixel_count', price: '$0.012' },
            ],
          },
        ],
        {},
      ),
    ).toMatchObject({
      rates: [
        { isPerOutput: true, unit: 'megapixel' },
        { unit: 'input-megapixel' },
      ],
      status: 'ok',
    });
  });

  it('stores the schema enum value when the billing label differs only by case', () => {
    const result = mapReplicateBillingTiers(
      HAILUO_2_3_FAST_BILLING_TIERS,
      HAILUO_2_3_FAST_INPUT_PROPERTIES,
    );
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    // The page says `768P`; the input schema's enum says `768p`.
    expect(result.rates[0]?.when.resolution).toBe('768p');
    expect(result.rates.map((rate) => rate.when.resolution)).toEqual([
      '768p',
      '768p',
      '1080p',
    ]);
  });
});

it('reproduces the reviewed Klein rates on refresh and fails closed on a changed target schema', () => {
  const endpoint = 'black-forest-labs/flux-2-klein-4b';
  const tiers = [
    {
      criteria: [],
      prices: ['input', 'output'].map((direction) => ({
        price: '$1',
        type: 'per-unit',
        title: `per thousand ${direction} image megapixels`,
        metric: `image_${direction}_megapixel_count`,
      })),
    },
  ];
  const map = (sizes: string[]) =>
    mapReplicateBillingTiers(
      tiers,
      { output_megapixels: { enum: sizes } },
      endpoint,
    );
  expect(map(['0.25', '0.5', '1', '2', '4'])).toEqual({
    status: 'ok',
    selectorKeys: ['output_megapixels'],
    rates: REVIEWED_RATE_SHEET_ENTRIES.find(
      (entry) => entry.endpoint === endpoint,
    )?.rates,
  });
  expect(map(['1', '2', '8'])).toMatchObject({ status: 'failed' });
});
