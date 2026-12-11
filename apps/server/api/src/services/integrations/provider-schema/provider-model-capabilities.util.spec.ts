import {
  deriveUnsetCapabilityColumns,
  pricedResolutionValues,
  providerModelCapabilities,
  providerModelResolutions,
  providerModelVideoInputs,
  readDurations,
} from '@api/services/integrations/provider-schema/provider-model-capabilities.util';
import happyWanOpenapi from '@api/services/prompt-builder/builders/replicate/fixtures/alibaba-happywan.schema.json';
import flux3Openapi from '@api/services/prompt-builder/builders/replicate/fixtures/flux-3-image.schema.json';
import nanoBanana3Openapi from '@api/services/prompt-builder/builders/replicate/fixtures/google-nano-banana-3.schema.json';
import { MODEL_OUTPUT_CAPABILITIES } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';

const happyWanInput = happyWanOpenapi.components.schemas.Input as Record<
  string,
  unknown
>;
const nanoBanana3Input = nanoBanana3Openapi.components.schemas.Input as Record<
  string,
  unknown
>;

describe('providerModelCapabilities', () => {
  it('reads HappyWan: durations past the -1 sentinel and the reference limit from its description', () => {
    const capabilities = providerModelCapabilities(
      happyWanInput,
      happyWanOpenapi as Record<string, unknown>,
    );
    expect(capabilities.durations).toEqual(
      Array.from({ length: 44 }, (_, index) => index + 2),
    );
    expect(capabilities.defaultDuration).toBe(5);
    expect(capabilities.maxReferences).toBe(50);
    expect(capabilities.hasEndFrame).toBe(true);
    expect(capabilities.hasAudioToggle).toBe(true);
  });

  it('reads Nano Banana 3 image_input as its reference field', () => {
    const capabilities = providerModelCapabilities(
      nanoBanana3Input,
      nanoBanana3Openapi as Record<string, unknown>,
    );
    expect(capabilities.isReferencesMandatory).toBe(false);
    // Its schema states no limit, so an operator override supplies the 14.
    expect(capabilities).not.toHaveProperty('maxReferences', 1);
    expect(capabilities.aspectRatios).toContain('match_input_image');
  });

  it('starts a sentinel range at 1 when the description states none', () => {
    expect(readDurations({ maximum: 4, minimum: -1 })).toEqual([1, 2, 3, 4]);
    expect(readDurations({ maximum: 100, minimum: 1 })).toEqual([]);
  });
});

describe('providerModelResolutions with sizes the provider picks', () => {
  const schema = {
    properties: {
      resolution: {
        default: 'auto',
        enum: ['auto', 'match_first_image', '1MP', '2MP', '1k'],
        type: 'string',
      },
    },
    type: 'object',
  };

  it('drops auto and match-input values and defaults to the first real size', () => {
    expect(providerModelResolutions(schema)).toEqual({
      defaultResolution: '1MP',
      resolutions: ['1MP', '2MP', '1k'],
    });
  });

  it('keeps a schema default that names a real size', () => {
    expect(
      providerModelResolutions({
        properties: {
          resolution: { default: '2MP', enum: ['auto', '1MP', '2MP'] },
        },
      }),
    ).toEqual({ defaultResolution: '2MP', resolutions: ['1MP', '2MP'] });
  });
});

describe('providerModelResolutions with priced sizes', () => {
  const schema = {
    properties: {
      resolution: {
        default: 'auto',
        enum: ['auto', '1MP', '2MP', '4MP', '1k', 'hd'],
        type: 'string',
      },
    },
    type: 'object',
  };

  it('offers only the sizes the contract prices, matching case-insensitively', () => {
    expect(providerModelResolutions(schema, {}, ['1mp', '2MP', '4MP'])).toEqual(
      { defaultResolution: '1MP', resolutions: ['1MP', '2MP', '4MP'] },
    );
  });

  it('falls back to the schema sizes when no rate names one of them', () => {
    expect(providerModelResolutions(schema, {}, ['8K'])).toEqual({
      defaultResolution: '1MP',
      resolutions: ['1MP', '2MP', '4MP', '1k', 'hd'],
    });
  });

  it('reads the priced sizes off the rates and ignores rates with no size', () => {
    expect(
      pricedResolutionValues([
        { when: { model_variant: 'fast', resolution: '1MP' } },
        { when: { model_variant: 'fast', resolution: '2MP' } },
        { when: { model_variant: 'fast' } },
      ]),
    ).toEqual(['1MP', '2MP']);
    expect(pricedResolutionValues([{ when: { duration: 5 } }])).toBeUndefined();
  });
});

describe('providerModelResolutions and providerModelVideoInputs', () => {
  it('keeps resolution values and lists video inputs without enabling them', () => {
    expect(
      providerModelResolutions(
        happyWanInput,
        happyWanOpenapi as Record<string, unknown>,
      ),
    ).toEqual({
      defaultResolution: '1080p',
      resolutions: ['480p', '720p', '1080p'],
    });
    expect(providerModelVideoInputs(happyWanInput)).toEqual([
      'reference_videos',
    ]);
  });
});

describe('deriveUnsetCapabilityColumns', () => {
  const flux3Input = flux3Openapi.components.schemas.Input as Record<
    string,
    unknown
  >;
  // A model listed after the code tables were written: no catalog entry.
  const discovered = {
    key: 'replicate-black-forest-labs-flux-3-1-image',
    provider: 'replicate',
  };

  it("fills a discovered model's empty columns from its provider schema", () => {
    const columns = deriveUnsetCapabilityColumns(
      discovered,
      flux3Input,
      flux3Openapi as Record<string, unknown>,
    );

    expect(columns.aspectRatios).toContain('9:16');
    expect(columns.defaultAspectRatio).toBe('auto');
    expect(columns.resolutions).toEqual(['768sq', '1k', '1.5k', '2k', '4k']);
    expect(columns.defaultResolution).toBe('1k');
    expect(columns.hasResolutionOptions).toBe(true);
    expect(columns.maxReferences).toBe(10);
    // No image count in the schema: one output per request.
    expect(columns.maxOutputs).toBe(1);
    expect(columns.isBatchSupported).toBe(false);
  });

  it('keeps a column someone already set', () => {
    const columns = deriveUnsetCapabilityColumns(
      { ...discovered, aspectRatios: ['1:1'], maxReferences: 3 },
      flux3Input,
      flux3Openapi as Record<string, unknown>,
    );

    expect(columns).not.toHaveProperty('aspectRatios');
    expect(columns).not.toHaveProperty('maxReferences');
    expect(columns.resolutions).toHaveLength(5);
  });

  it('leaves a model a code table curates, a Crun route and an empty schema alone', () => {
    const [curatedKey] = Object.keys(MODEL_OUTPUT_CAPABILITIES);
    expect(
      deriveUnsetCapabilityColumns(
        { key: curatedKey, provider: 'replicate' },
        flux3Input,
        flux3Openapi as Record<string, unknown>,
      ),
    ).toEqual({});
    expect(
      deriveUnsetCapabilityColumns(
        { ...discovered, provider: 'crun' },
        flux3Input,
      ),
    ).toEqual({});
    expect(
      deriveUnsetCapabilityColumns(discovered, { properties: {} }),
    ).toEqual({});
    expect(deriveUnsetCapabilityColumns(discovered, null)).toEqual({});
  });
});
