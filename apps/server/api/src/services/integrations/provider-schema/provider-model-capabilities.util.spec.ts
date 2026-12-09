import {
  providerModelCapabilities,
  providerModelResolutions,
  providerModelVideoInputs,
  readDurations,
} from '@api/services/integrations/provider-schema/provider-model-capabilities.util';
import happyWanOpenapi from '@api/services/prompt-builder/builders/replicate/fixtures/alibaba-happywan.schema.json';
import nanoBanana3Openapi from '@api/services/prompt-builder/builders/replicate/fixtures/google-nano-banana-3.schema.json';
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
