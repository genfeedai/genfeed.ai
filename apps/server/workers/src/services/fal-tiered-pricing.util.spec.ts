import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseContractReviewedPricing } from '@api/collections/models/utils/model-billable-pricing-profile.util';
import { quoteModelBillablePricing } from '@genfeedai/pricing';
import type { Prisma } from '@genfeedai/prisma';
import {
  type NormalizedFalPrice,
  normalizeFalPrice,
} from '@workers/crons/fal-model-watcher/fal-pricing';
import {
  type FalCandidateContract,
  holdUnreviewedFlatPrice,
  prepareFalModelContract,
} from '@workers/services/fal-model-contract.util';
import { mapFalTieredPricing } from '@workers/services/fal-tiered-pricing.util';

/*
 * Every payload below uses a shape already recorded in this repository:
 * - flat prices from test/fixtures/fal/pricing.json;
 * - a tier stated as a top-level key beside the canonical fields, as
 *   provider-model-import.spec.ts pages it (`resolution: '1080p'`);
 * - a tier nested under `conditions`, as pricing.json records it for
 *   fal-ai/conditional-image;
 * - the authenticated Seedance 2.0 contract, priced per 1000 tokens, from
 *   test/fixtures/fal/seedance-contracts.json.
 * Fal's live API has only been recorded returning one flat price per endpoint,
 * so the tier values themselves are illustrative within those two formats.
 */
const fixtureDir = fileURLToPath(
  new URL('../../test/fixtures/fal/', import.meta.url),
);
function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(join(fixtureDir, name), 'utf8')) as T;
}
const imageOpenapi = fixture<Record<string, unknown>>('image-openapi.json');
const videoOpenapi = fixture<Record<string, unknown>>('video-openapi.json');
const pricingFixture = fixture<{ prices: Array<Record<string, unknown>> }>(
  'pricing.json',
);
const seedanceContracts = fixture<
  Array<{
    endpoint: string;
    providerCategory: string;
    contract: {
      openapi: Record<string, unknown>;
      pricing: NormalizedFalPrice[];
    };
  }>
>('seedance-contracts.json');

const VIDEO_ENDPOINT = 'fal-ai/modern-video/image-to-video';
const OBSERVED_AT = new Date('2026-12-01T00:00:00.000Z');
const QUOTED_AT = '2026-12-02T00:00:00.000Z';

/** The recorded image schema without image_size: no pricing selector. */
const flatImageOpenapi = structuredClone(imageOpenapi);
delete (
  flatImageOpenapi.components as {
    schemas: { ModernImageEditInput: { properties: Record<string, unknown> } };
  }
).schemas.ModernImageEditInput.properties.image_size;

/** The recorded video schema with an audio toggle beside its resolutions. */
const audioVideoOpenapi = structuredClone(videoOpenapi);
(
  audioVideoOpenapi.components as {
    schemas: {
      ModernImageToVideoInput: { properties: Record<string, unknown> };
    };
  }
).schemas.ModernImageToVideoInput.properties.generate_audio = {
  default: true,
  type: 'boolean',
};

function videoProperties(
  openapi: Record<string, unknown> = videoOpenapi,
): Record<string, unknown> {
  const schemas = (
    openapi.components as {
      schemas: Record<string, { properties?: Record<string, unknown> }>;
    }
  ).schemas;
  return {
    ...schemas.ModernImageToVideoInput?.properties,
    duration: schemas.Duration,
  };
}

function topLevelTier(
  endpoint: string,
  unit: string,
  unitPrice: string,
  dimensions: Record<string, unknown>,
): Record<string, unknown> {
  return {
    currency: 'USD',
    endpoint_id: endpoint,
    unit,
    unit_price: unitPrice,
    ...dimensions,
  };
}

function nestedTier(
  endpoint: string,
  unit: string,
  unitPrice: string,
  conditions: Record<string, unknown>,
): Record<string, unknown> {
  return {
    conditions,
    currency: 'USD',
    endpoint_id: endpoint,
    unit,
    unit_price: unitPrice,
  };
}

function prepare(
  endpoint: string,
  category: string,
  openapi: Record<string, unknown>,
  rawPrices: Array<Record<string, unknown>>,
): FalCandidateContract {
  return holdUnreviewedFlatPrice(
    prepareFalModelContract(
      { endpoint_id: endpoint, metadata: { category }, openapi },
      rawPrices,
      OBSERVED_AT,
    ),
  );
}

/**
 * Approve the candidate exactly as an operator would, then quote one request
 * through the same reader and quoter billing uses.
 */
function quote(
  endpoint: string,
  candidate: FalCandidateContract,
  requiredSelectorKeys: string[],
  request: {
    duration?: number;
    framesPerSecond?: number;
    height?: number;
    outputs?: number;
    selectors?: Record<string, string | number | boolean>;
    width?: number;
  },
) {
  const pricing = parseContractReviewedPricing(
    { endpoint, isFree: false, provider: 'fal' },
    {
      conditionalDimensions:
        candidate.conditionalDimensions as Prisma.JsonValue,
      discoveredAt: OBSERVED_AT,
      endpoint,
      lastSeenAt: OBSERVED_AT,
      pricing: candidate.pricing as unknown as Prisma.JsonValue,
      provider: 'fal',
      version: candidate.version,
    },
  );
  if (!pricing) throw new Error('Approved contract has no readable rates');
  return quoteModelBillablePricing(
    {
      key: endpoint,
      provider: 'fal',
      isActive: true,
      isDeleted: false,
      isFree: false,
      pricingType: candidate.pricingType,
      providerCostUsd: null,
      cost: 0,
      costPerUnit: null,
      minCost: null,
      requiredSelectorKeys,
      requiresReviewedRates: true,
      hasPendingRate: false,
      rateVersion: candidate.version,
      reviewedPricing: pricing,
    },
    { modelKey: endpoint, provider: 'fal', ...request },
    1,
    QUOTED_AT,
  );
}

describe('mapFalTieredPricing', () => {
  const resolutionTiers = [
    topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.17', {
      resolution: '720p',
    }),
    topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.29', {
      resolution: '1080p',
    }),
  ].map(normalizeFalPrice);

  it('keys each tier on the input-schema selector it names', () => {
    expect(
      mapFalTieredPricing(resolutionTiers, videoProperties(), ['resolution']),
    ).toEqual({
      rates: [
        {
          component: 'output',
          isPerOutput: true,
          unit: 'second',
          unitPriceUsd: 0.17,
          when: { resolution: '720p' },
        },
        {
          component: 'output',
          isPerOutput: true,
          unit: 'second',
          unitPriceUsd: 0.29,
          when: { resolution: '1080p' },
        },
      ],
      selectorKeys: ['resolution'],
      status: 'ok',
    });
  });

  it('reads a tier nested under conditions and returns the schema spelling of its value', () => {
    const properties = videoProperties();
    properties.resolution = { enum: ['720p', '4k'], type: 'string' };
    const mapped = mapFalTieredPricing(
      [
        nestedTier(VIDEO_ENDPOINT, 'video_second', '0.2', {
          resolution: '720p',
        }),
        nestedTier(VIDEO_ENDPOINT, 'video_second', '0.6', {
          resolution: '4K',
        }),
      ].map(normalizeFalPrice),
      properties,
      ['resolution'],
    );
    expect(mapped).toMatchObject({ status: 'ok' });
    expect(
      mapped.status === 'ok' && mapped.rates.map((rate) => rate.when),
    ).toEqual([{ resolution: '720p' }, { resolution: '4k' }]);
  });

  it.each([
    [
      'a dimension the schema has no field for',
      [
        topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.17', {
          resolution: '720p',
        }),
        topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.29', {
          with_audio: true,
        }),
      ],
      'unmapped_pricing_dimension:with_audio',
    ],
    [
      'a value the schema does not offer',
      [
        topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.17', {
          resolution: '720p',
        }),
        topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.29', {
          resolution: '4k',
        }),
      ],
      'value_not_in_schema:resolution=4k',
    ],
    [
      'an untiered base price beside a tier',
      [
        topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.17', {}),
        topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.29', {
          resolution: '1080p',
        }),
      ],
      'inconsistent_pricing_dimensions',
    ],
    [
      'two prices for the same tier',
      [
        topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.17', {
          resolution: '720p',
        }),
        topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.19', {
          resolution: '720p',
        }),
        topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.29', {
          resolution: '1080p',
        }),
      ],
      'ambiguous_tiers:resolution=720p',
    ],
    [
      'a schema value no tier prices',
      [
        topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.29', {
          resolution: '1080p',
        }),
      ],
      'uncovered_tier:resolution=720p',
    ],
    [
      'tiers billed in different units',
      [
        topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.17', {
          resolution: '720p',
        }),
        topLevelTier(VIDEO_ENDPOINT, 'request', '1.5', {
          resolution: '1080p',
        }),
      ],
      'mixed_pricing_units',
    ],
    [
      'a unit with no stated meaning',
      [
        topLevelTier(VIDEO_ENDPOINT, 'gpu_second', '0.0004', {
          resolution: '720p',
        }),
        topLevelTier(VIDEO_ENDPOINT, 'gpu_second', '0.0008', {
          resolution: '1080p',
        }),
      ],
      'unsupported_unit:gpu_second',
    ],
    [
      'a price below a micro-dollar',
      [
        topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.0000001', {
          resolution: '720p',
        }),
        topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.29', {
          resolution: '1080p',
        }),
      ],
      'unit_price_below_minimum_precision',
    ],
  ])('quarantines %s', (_case, rawPrices, reason) => {
    expect(
      mapFalTieredPricing(rawPrices.map(normalizeFalPrice), videoProperties(), [
        'resolution',
      ]),
    ).toEqual({ reason, status: 'failed' });
  });

  it('quarantines a required selector the tiers leave unpriced instead of calling it invariant', () => {
    expect(
      mapFalTieredPricing(resolutionTiers, videoProperties(audioVideoOpenapi), [
        'resolution',
        'generate_audio',
      ]),
    ).toEqual({
      reason: 'unpriced_pricing_selector:generate_audio',
      status: 'failed',
    });
  });

  it('does not read with_audio as the schema generate_audio field', () => {
    const seedance = seedanceContracts.find(
      (row) => row.endpoint === 'bytedance/seedance-2.0/text-to-video',
    );
    const properties = seedance?.contract.openapi
      ? (
          seedance.contract.openapi.components as {
            schemas: Record<string, { properties?: Record<string, unknown> }>;
          }
        ).schemas.Seedance2TextToVideoInput?.properties
      : undefined;
    expect(properties).toHaveProperty('generate_audio');
    expect(
      mapFalTieredPricing(
        [
          nestedTier('fal-ai/conditional-video', 'video_second', '0.15', {
            resolution: '4K',
            with_audio: false,
          }),
          nestedTier('fal-ai/conditional-video', 'video_second', '0.3', {
            resolution: '4K',
            with_audio: true,
          }),
        ].map(normalizeFalPrice),
        properties ?? {},
        [],
      ),
    ).toEqual({
      reason: 'unmapped_pricing_dimension:with_audio',
      status: 'failed',
    });
  });
});

describe('fal pricing fixtures, end to end to a quote', () => {
  it('flat: keeps the single flat price contract and quotes it', () => {
    const candidate = prepare(
      'fal-ai/per-image',
      'image-to-image',
      flatImageOpenapi,
      pricingFixture.prices.filter(
        (price) => price.endpoint_id === 'fal-ai/per-image',
      ),
    );
    expect(candidate).toMatchObject({
      mappingStatus: 'supported',
      pricing: [expect.objectContaining({ unitPrice: '0.025' })],
      unsupportedReason: null,
    });
    expect(
      quote('fal-ai/per-image', candidate, [], { outputs: 2 }),
    ).toMatchObject({ snapshot: { providerCostUsd: 0.05 }, status: 'priced' });
  });

  it('resolution-tiered: prices each resolution at its own tier', () => {
    const candidate = prepare(VIDEO_ENDPOINT, 'image-to-video', videoOpenapi, [
      topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.17', {
        resolution: '720p',
      }),
      topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.29', {
        resolution: '1080p',
      }),
    ]);
    expect(candidate).toMatchObject({
      mappingStatus: 'supported',
      pricing: {
        source: 'fal-pricing-api',
        sourceUrl: 'https://api.fal.ai/v1/models/pricing',
        verifiedAt: OBSERVED_AT.toISOString(),
      },
      pricingType: 'conditional',
      unsupportedReason: null,
    });
    expect(
      quote(VIDEO_ENDPOINT, candidate, ['resolution'], {
        duration: 5,
        selectors: { resolution: '1080p' },
      }),
    ).toMatchObject({ snapshot: { providerCostUsd: 1.45 }, status: 'priced' });
    expect(
      quote(VIDEO_ENDPOINT, candidate, ['resolution'], {
        duration: 5,
        selectors: { resolution: '720p' },
      }),
    ).toMatchObject({ snapshot: { providerCostUsd: 0.85 }, status: 'priced' });
  });

  it('duration-tiered: prices the clip by the duration the request bills', () => {
    const candidate = prepare(VIDEO_ENDPOINT, 'image-to-video', videoOpenapi, [
      topLevelTier(VIDEO_ENDPOINT, 'request', '0.5', {
        duration: '5',
        resolution: '720p',
      }),
      topLevelTier(VIDEO_ENDPOINT, 'request', '1', {
        duration: '10',
        resolution: '720p',
      }),
      topLevelTier(VIDEO_ENDPOINT, 'request', '0.8', {
        duration: '5',
        resolution: '1080p',
      }),
      topLevelTier(VIDEO_ENDPOINT, 'request', '1.6', {
        duration: '10',
        resolution: '1080p',
      }),
    ]);
    expect(candidate).toMatchObject({ mappingStatus: 'supported' });
    expect(
      quote(VIDEO_ENDPOINT, candidate, ['resolution'], {
        duration: 10,
        selectors: { resolution: '1080p' },
      }),
    ).toMatchObject({ snapshot: { providerCostUsd: 1.6 }, status: 'priced' });
  });

  it('audio toggle: prices audio on and off at their own tiers', () => {
    const tiers = [
      ['720p', false, '0.1'],
      ['720p', true, '0.15'],
      ['1080p', false, '0.2'],
      ['1080p', true, '0.3'],
    ] as const;
    const candidate = prepare(
      VIDEO_ENDPOINT,
      'image-to-video',
      audioVideoOpenapi,
      tiers.map(([resolution, withAudio, price]) =>
        nestedTier(VIDEO_ENDPOINT, 'video_second', price, {
          generate_audio: withAudio,
          resolution,
        }),
      ),
    );
    expect(candidate).toMatchObject({ mappingStatus: 'supported' });
    const required = ['resolution', 'generate_audio'];
    expect(
      quote(VIDEO_ENDPOINT, candidate, required, {
        duration: 10,
        selectors: { generate_audio: true, resolution: '1080p' },
      }),
    ).toMatchObject({ snapshot: { providerCostUsd: 3 }, status: 'priced' });
    expect(
      quote(VIDEO_ENDPOINT, candidate, required, {
        duration: 10,
        selectors: { generate_audio: false, resolution: '1080p' },
      }),
    ).toMatchObject({ snapshot: { providerCostUsd: 2 }, status: 'priced' });
  });

  it('per-1000-token video: the reviewed Seedance tariff quotes; the generic parser does not guess a token formula', () => {
    const endpoint = 'bytedance/seedance-2.0/text-to-video';
    const recorded = seedanceContracts.find((row) => row.endpoint === endpoint);
    if (!recorded) throw new Error('Missing recorded Seedance contract');
    const rawPrices = recorded.contract.pricing.map((price) => ({
      currency: price.currency,
      endpoint_id: price.endpoint,
      unit: price.unit,
      unit_price: price.unitPrice,
      ...price.conditionalDimensions,
    }));
    const candidate = prepare(
      endpoint,
      recorded.providerCategory,
      recorded.contract.openapi,
      rawPrices,
    );
    expect(candidate).toMatchObject({
      mappingStatus: 'supported',
      pricing: { source: 'fal-seedance-token-tariff' },
    });
    expect(
      quote(endpoint, candidate, ['resolution'], {
        duration: 5,
        framesPerSecond: 24,
        height: 720,
        selectors: { resolution: '720p' },
        width: 1280,
      }),
    ).toMatchObject({ snapshot: { providerCostUsd: 1.512 }, status: 'priced' });

    // The same recorded price on an endpoint with no reviewed tariff.
    const other = prepare(
      'fal-ai/other-token-video/text-to-video',
      recorded.providerCategory,
      recorded.contract.openapi,
      rawPrices.map((price) => ({
        ...price,
        endpoint_id: 'fal-ai/other-token-video/text-to-video',
      })),
    );
    expect(other).toMatchObject({
      mappingStatus: 'quarantined',
      unsupportedReason: 'unsupported_unit:1000_tokens',
    });
    expect(
      mapFalTieredPricing(
        [
          {
            ...normalizeFalPrice(rawPrices[0] ?? {}),
            conditionalDimensions: {},
          },
          {
            ...normalizeFalPrice(rawPrices[0] ?? {}),
            conditionalDimensions: { resolution: '1080p' },
          },
        ],
        {},
        [],
      ),
    ).toMatchObject({ status: 'failed' });
  });

  it('unmappable: quarantines the recorded conditional price whose dimensions the schema lacks', () => {
    const candidate = prepare(
      'fal-ai/conditional-image',
      'image-to-image',
      imageOpenapi,
      pricingFixture.prices.filter(
        (price) => price.endpoint_id === 'fal-ai/conditional-image',
      ),
    );
    expect(candidate).toMatchObject({
      mappingStatus: 'quarantined',
      unsupportedReason: 'unmapped_pricing_dimension:resolution',
    });
    expect(Array.isArray(candidate.pricing)).toBe(true);
  });

  it('unmappable: quarantines the recorded base price paged beside a resolution tier', () => {
    const candidate = prepare(VIDEO_ENDPOINT, 'image-to-video', videoOpenapi, [
      topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.17', {}),
      topLevelTier(VIDEO_ENDPOINT, 'video_second', '0.29', {
        resolution: '1080p',
      }),
    ]);
    expect(candidate).toMatchObject({
      mappingStatus: 'quarantined',
      unsupportedReason: 'inconsistent_pricing_dimensions',
    });
    expect(candidate.pricing).toHaveLength(2);
  });
});
