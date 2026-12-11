import {
  type ModelWithPricingContracts,
  projectModelDurationsByResolution,
  projectRegistryModelDocument,
} from '@api/collections/models/utils/model-reviewed-pricing.util';
import { describe, expect, it } from 'vitest';

type Contract = NonNullable<
  ModelWithPricingContracts['providerContracts']
>[number];

function rate(resolution: string, duration: number, unitPriceUsd: number) {
  return {
    component: 'output',
    unit: 'output',
    unitPriceUsd,
    when: { duration, resolution },
  };
}

function contract(overrides: Partial<Contract> = {}): Contract {
  return {
    conditionalDimensions: {},
    discoveredAt: new Date('2026-10-01T00:00:00.000Z'),
    endpoint: 'minimax/hailuo-2.3-fast',
    lastSeenAt: new Date('2026-10-06T00:00:00.000Z'),
    mappingStatus: 'supported',
    pricing: {
      currency: 'USD',
      rates: [
        rate('768p', 6, 0.19),
        rate('768p', 10, 0.32),
        rate('1080p', 6, 0.33),
      ],
      sourceUrl: 'https://replicate.com/minimax/hailuo-2.3-fast',
      verifiedAt: '2026-10-06T09:45:37.023Z',
    },
    provider: 'replicate',
    reviewStatus: 'approved',
    version: 'v1',
    ...overrides,
  } as Contract;
}

function model(
  providerContracts: Contract[] | undefined,
): ModelWithPricingContracts {
  return {
    cost: 0,
    endpoint: 'minimax/hailuo-2.3-fast',
    isActive: true,
    isDeleted: false,
    isFree: false,
    key: 'minimax/hailuo-2.3-fast',
    pricingType: 'conditional',
    provider: 'replicate',
    providerContracts,
    reviewedProviderContractVersion: 'v1',
  } as unknown as ModelWithPricingContracts;
}

describe('projectModelDurationsByResolution', () => {
  it('reads each resolution’s clip lengths from the reviewed rates', () => {
    expect(projectModelDurationsByResolution(model([contract()]))).toEqual({
      '1080p': [6],
      '768p': [6, 10],
    });
  });

  it('follows the provider when a reviewed contract adds a length', () => {
    const updated = contract({
      pricing: {
        currency: 'USD',
        rates: [
          rate('768p', 6, 0.19),
          rate('1080p', 6, 0.33),
          rate('1080p', 10, 0.6),
        ],
        sourceUrl: 'https://replicate.com/minimax/hailuo-2.3-fast',
        verifiedAt: '2026-10-06T09:45:37.023Z',
      },
    });
    expect(projectModelDurationsByResolution(model([updated]))).toEqual({
      '1080p': [6, 10],
      '768p': [6],
    });
  });

  it('has no limits without an approved reviewed contract', () => {
    expect(projectModelDurationsByResolution(model(undefined))).toBeUndefined();
    expect(
      projectModelDurationsByResolution(
        model([contract({ reviewStatus: 'pending' })]),
      ),
    ).toBeUndefined();
  });
});

describe('projectRegistryModelDocument capability columns', () => {
  const discovered = {
    ...model(undefined),
    aspectRatios: [],
    key: 'replicate-acme-image-9',
    maxOutputs: null,
    providerInputSchema: {
      properties: {
        aspect_ratio: { default: '1:1', enum: ['1:1', '16:9'], type: 'string' },
        resolution: { default: '2k', enum: ['1k', '2k'], type: 'string' },
      },
    },
  } as unknown as ModelWithPricingContracts;

  it('shows a discovered model the controls its reviewed schema implies', () => {
    const projected = projectRegistryModelDocument(discovered);

    expect(projected.aspectRatios).toEqual(['1:1', '16:9']);
    expect(projected.defaultAspectRatio).toBe('1:1');
    expect(projected.resolutions).toEqual(['1k', '2k']);
    expect(projected.defaultResolution).toBe('2k');
    expect(projected.maxOutputs).toBe(1);
  });

  it('keeps what an operator set on the row', () => {
    const projected = projectRegistryModelDocument({
      ...discovered,
      aspectRatios: ['9:16'],
    } as unknown as ModelWithPricingContracts);

    expect(projected.aspectRatios).toEqual(['9:16']);
    expect(projected.resolutions).toEqual(['1k', '2k']);
  });
});

describe('projectRegistryModelDocument priced sizes', () => {
  const schema = {
    properties: {
      resolution: {
        default: '1080p',
        enum: ['768p', '1080p', '4k'],
        type: 'string',
      },
    },
  };

  it('offers only the sizes the reviewed rates price', () => {
    const projected = projectRegistryModelDocument({
      ...model([contract()]),
      aspectRatios: [],
      key: 'replicate-acme-video-9',
      providerInputSchema: schema,
      resolutions: [],
    } as unknown as ModelWithPricingContracts);

    expect(projected.resolutions).toEqual(['768p', '1080p']);
    expect(projected.defaultResolution).toBe('1080p');
  });

  it('keeps the resolutions an operator set on the row', () => {
    const projected = projectRegistryModelDocument({
      ...model([contract()]),
      aspectRatios: [],
      key: 'replicate-acme-video-9',
      providerInputSchema: schema,
      resolutions: ['4k'],
    } as unknown as ModelWithPricingContracts);

    expect(projected.resolutions).toEqual(['4k']);
  });
});

describe('projectRegistryModelDocument strengths', () => {
  const discovered = {
    ...model(undefined),
    category: 'image',
    description: 'Renders legible text and logos on posters',
    key: 'replicate-acme-image-9',
    operatorOverriddenFields: [],
    recommendedFor: [],
  } as unknown as ModelWithPricingContracts;

  it('shows a discovered model the strengths its provider text implies', () => {
    expect(projectRegistryModelDocument(discovered).recommendedFor).toEqual([
      'text-rendering',
    ]);
  });

  it('shows only the operator list once an operator owns it', () => {
    const projected = projectRegistryModelDocument({
      ...discovered,
      operatorOverriddenFields: ['recommendedFor'],
      recommendedFor: ['portrait'],
    } as unknown as ModelWithPricingContracts);

    expect(projected.recommendedFor).toEqual(['portrait']);
  });
});
