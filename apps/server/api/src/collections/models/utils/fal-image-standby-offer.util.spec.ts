import { FAL_IMAGE_STANDBY_REGISTRATIONS } from '@api/seeds/model-provider-offers.seed';
import { compileNanoBanana2GenerationBrief } from '@api/services/generation-brief/compile-nano-banana-2-generation-brief';
import { buildFlux3ImageInput } from '@api/services/prompt-builder/builders/replicate/flux-3-image.builder';
import { imageGenerationBriefSchema } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import {
  FAL_IMAGE_STANDBY_OFFERS,
  FLUX_3_ASPECT_RATIOS,
  FLUX_3_RESOLUTIONS,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';
import { mapProviderOfferInput } from './provider-offer-input.util';

const PICTURE = 'https://cdn.example.org/source.jpg';

/** The path a quote and a failover take, on the schema the seed registers. */
function map(
  { endpoint }: { endpoint: string },
  providerInput: Record<string, unknown>,
) {
  const registration = FAL_IMAGE_STANDBY_REGISTRATIONS.find(
    (entry) => entry.endpoint === endpoint,
  );
  if (!registration) throw new Error(`No registration for ${endpoint}`);
  return mapProviderOfferInput(
    registration.schema,
    { height: 1080, outputs: 1, providerInput, width: 1920 },
    { endpoint, provider: 'fal' },
  );
}

describe('Nano Banana Pro on fal', () => {
  const { NANO_BANANA_PRO_TEXT: TEXT, NANO_BANANA_PRO_EDIT: EDIT } =
    FAL_IMAGE_STANDBY_OFFERS;
  const { dispatch } = compileNanoBanana2GenerationBrief({
    brief: imageGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'off',
      intent: { objective: 'a lighthouse' },
      mediaKind: 'image',
      output: { aspectRatio: '16:9' },
      version: 1,
    }),
    modelKey: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO,
  } as Parameters<typeof compileNanoBanana2GenerationBrief>[0]);

  it('draws the request Genfeed compiles for Replicate, at the strictest filter', () => {
    expect(map(TEXT, dispatch)).toEqual({
      aspect_ratio: '16:9',
      output_format: 'jpeg',
      prompt: dispatch.prompt,
      resolution: '2K',
      safety_tolerance: '1',
    });
    expect(map(EDIT, dispatch)).toBeNull();
  });

  it('sends reference pictures to the endpoint that takes them', () => {
    const native = {
      ...dispatch,
      aspect_ratio: 'match_input_image',
      image_input: [PICTURE],
    };
    expect(map(EDIT, native)).toEqual({
      aspect_ratio: 'auto',
      image_urls: [PICTURE],
      output_format: 'jpeg',
      prompt: dispatch.prompt,
      resolution: '2K',
      safety_tolerance: '1',
    });
    expect(map(TEXT, native)).toBeNull();
  });

  it.each([
    ['no resolution', { resolution: undefined }],
    ['a tier without a price', { resolution: '512' }],
    ['a fallback model', { allow_fallback_model: true }],
    ['an unknown filter level', { safety_filter_level: 'custom' }],
    ['a looser fal filter', { safety_tolerance: '6' }],
    ['a transparent background', { transparent_background: true }],
    ['another file format', { output_format: 'webp' }],
  ])('declines %s', (_label, change) => {
    expect(map(TEXT, { ...dispatch, ...change })).toBeNull();
  });
});

describe('FLUX.3 on fal', () => {
  const { FLUX_3_TEXT: TEXT, FLUX_3_EDIT: EDIT } = FAL_IMAGE_STANDBY_OFFERS;

  it.each(FLUX_3_RESOLUTIONS)(
    'draws the same text request at %s',
    (resolution) => {
      const native = buildFlux3ImageInput(
        'a lighthouse',
        [],
        resolution,
        '16:9',
      );
      expect(map(TEXT, native)).toEqual({
        aspect_ratio: '16:9',
        enable_prompt_expansion: false,
        output_format: 'jpeg',
        prompt: 'a lighthouse',
        resolution,
        safety_tolerance: 2,
      });
      expect(map(EDIT, native)).toBeNull();
    },
  );

  it('edits the same pictures, in the same order', () => {
    const pictures = [PICTURE, `${PICTURE}?second`];
    const native = buildFlux3ImageInput('add a boat', pictures, '2k');
    expect(map(EDIT, native)).toMatchObject({
      aspect_ratio: 'auto',
      image_urls: pictures,
      resolution: '2k',
    });
    expect(map(TEXT, native)).toBeNull();
  });

  it('keeps only the shape fal does not list on Replicate', () => {
    const refused = FLUX_3_ASPECT_RATIOS.filter(
      (ratio) => !map(TEXT, buildFlux3ImageInput('x', [], '1k', ratio)),
    );
    expect(refused).toEqual(['9:21']);
  });

  it.each([
    ['web research', { grounding: true }],
    ['another JPEG quality', { output_quality: 100 }],
    ['another safety level', { safety_tolerance: 4 }],
    ['a seed', { seed: 7 }],
  ])('declines %s', (_label, change) => {
    const native = { ...buildFlux3ImageInput('a lighthouse'), ...change };
    expect(map(TEXT, native)).toBeNull();
  });
});
