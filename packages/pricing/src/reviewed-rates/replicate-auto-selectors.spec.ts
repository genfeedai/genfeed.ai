import { describe, expect, it } from 'vitest';
import { mapReplicateBillingTiers } from './replicate-billing-tiers';

const MODES = ['quality', 'fast'] as const;
const SIZES: ReadonlyArray<readonly [string, number, number]> = [
  ['1MP', 0.03, 0.015],
  ['2MP', 0.042, 0.024],
  ['4MP', 0.06, 0.04],
  ['16MP', 0.28, 0.11],
];

/** The shape of black-forest-labs/flux-3.1-image's public billing tiers. */
const FLUX_TIERS = MODES.flatMap((mode, index) =>
  SIZES.map(([size, quality, fast]) => ({
    criteria: [
      {
        description: mode,
        subtype: 'string',
        title: 'model variant',
        type: 'equals',
        value: mode,
      },
      {
        description: size,
        subtype: 'string',
        title: 'target resolution',
        type: 'equals',
        value: size,
      },
    ],
    prices: [
      {
        metric: 'image_output_count',
        price: `$${index === 0 ? quality : fast}`,
        title: 'per output image',
        type: 'per-unit',
      },
    ],
  })),
);

const FLUX_PROPERTIES = {
  mode: { default: 'quality', enum: ['quality', 'fast'], type: 'string' },
  prompt: { type: 'string' },
  resolution: {
    default: 'auto',
    enum: ['auto', '1MP', '2MP', '4MP', '16MP', '1k', 'hd'],
    type: 'string',
  },
};

const NEEDS_ENTRY = {
  reason: 'model variant needs a resolver entry',
  status: 'failed',
};

describe('mapReplicateBillingTiers without a resolver entry', () => {
  it('prices a variant the one input field that holds every tier value selects', () => {
    const mapping = mapReplicateBillingTiers(
      FLUX_TIERS,
      FLUX_PROPERTIES,
      'black-forest-labs/flux-9-image',
    );
    expect(mapping.status).toBe('ok');
    if (mapping.status !== 'ok') return;
    expect(mapping.selectorKeys).toEqual(['model_variant', 'resolution']);
    expect(mapping.rates).toHaveLength(8);
    expect(
      mapping.rates.find(
        (rate) =>
          rate.when.model_variant === 'fast' && rate.when.resolution === '1MP',
      )?.unitPriceUsd,
    ).toBe(0.015);
    expect(mapping.variantRules).toEqual([
      {
        criterionTitle: 'model variant',
        derive: {
          default: 'quality',
          field: 'mode',
          fieldType: 'string',
          kind: 'field',
          valueMap: { fast: 'fast', quality: 'quality' },
        },
        selectorKey: 'model_variant',
      },
    ]);
  });

  it('stays unmapped when two input fields could carry the variant', () => {
    expect(
      mapReplicateBillingTiers(
        FLUX_TIERS,
        {
          ...FLUX_PROPERTIES,
          speed: {
            default: 'quality',
            enum: ['quality', 'fast'],
            type: 'string',
          },
        },
        'black-forest-labs/flux-9-image',
      ),
    ).toEqual(NEEDS_ENTRY);
  });

  it('stays unmapped when no input field holds every tier value', () => {
    expect(
      mapReplicateBillingTiers(
        FLUX_TIERS,
        {
          ...FLUX_PROPERTIES,
          mode: { default: 'quality', enum: ['quality'], type: 'string' },
        },
        'black-forest-labs/flux-9-image',
      ),
    ).toEqual(NEEDS_ENTRY);
  });

  it('fails closed when the schema default is not a priced value', () => {
    const mapping = mapReplicateBillingTiers(
      FLUX_TIERS,
      {
        ...FLUX_PROPERTIES,
        mode: {
          default: 'auto',
          enum: ['auto', 'quality', 'fast'],
          type: 'string',
        },
      },
      'black-forest-labs/flux-9-image',
    );
    expect(mapping.status).toBe('failed');
  });

  it('maps the one boolean audio field for an audio criterion', () => {
    const tiers = [true, false].map((audio) => ({
      criteria: [
        {
          subtype: 'boolean',
          title: 'with audio',
          type: 'equals',
          value: audio,
        },
      ],
      prices: [
        {
          metric: 'video_output_duration_seconds',
          price: audio ? '$0.4' : '$0.2',
          type: 'per-unit',
        },
      ],
    }));
    const mapping = mapReplicateBillingTiers(
      tiers,
      {
        generate_audio: { default: true, type: 'boolean' },
        prompt: { type: 'string' },
      },
      'acme/video-9',
    );
    expect(mapping.status).toBe('ok');
    if (mapping.status !== 'ok') return;
    expect(mapping.variantRules?.[0]?.derive).toMatchObject({
      field: 'generate_audio',
      kind: 'field',
    });
  });
});
