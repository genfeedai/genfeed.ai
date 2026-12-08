import { describe, expect, it } from 'vitest';
import {
  canonicalStructuredPromptSchema,
  getStructuredPromptJsonSchema,
  STRUCTURED_PROMPT_ASSET_TYPES,
  voiceStructuredPromptSchema,
} from '../../src/api-types/contracts/structured-asset-prompt.contract';

describe('canonicalStructuredPromptSchema', () => {
  it('accepts valid image, video, music, and voice structured prompts', () => {
    const image = canonicalStructuredPromptSchema.parse({
      assetType: 'image',
      avoid: ['watermarks', 'extra fingers'],
      camera: 'close-up eye-level framing',
      intent: 'Candid founder photo for launch post',
      lens: 'iPhone 16 Pro, 4K',
      lighting: 'golden hour side sunlight',
      mood: 'warm and authentic',
      scene: 'sunlit minimalist coffee shop',
      style: 'editorial documentary photography',
      subject: 'startup founder holding an espresso cup',
      theme: 'black, white, and orange palette',
    });
    expect(image.assetType).toBe('image');

    const video = canonicalStructuredPromptSchema.parse({
      action: 'walks to the studio desk and opens a laptop',
      assetType: 'video',
      camera: 'medium tracking shot',
      cameraMovement: 'smooth lateral dolly-in',
      pacing: 'measured 5-second beat',
      sounds: ['light footsteps', 'soft laptop hinge click'],
      subject: 'startup founder in a dark jacket',
    });
    expect(video.assetType).toBe('video');

    const music = canonicalStructuredPromptSchema.parse({
      assetType: 'music',
      genre: 'modern indie electronic',
      instruments: ['warm analog synths', 'crisp electronic drums'],
      mood: 'uplifting and confident',
      structure: '4-bar intro building into an energetic hook',
      tempo: '118 BPM',
      vocals: 'Instrumental only',
    });
    expect(music.assetType).toBe('music');

    const voice = canonicalStructuredPromptSchema.parse({
      assetType: 'voice',
      delivery: 'warm, conversational',
      pacing: '1.05x',
      script: 'Welcome to Genfeed.\n\nLet us build something great.',
    });
    expect(voice.assetType).toBe('voice');
    if (voice.assetType === 'voice') {
      expect(voice.isVerbatim).toBe(true);
      expect(voice.script).toBe(
        'Welcome to Genfeed.\n\nLet us build something great.',
      );
    }
  });

  it('defaults voice isVerbatim to true and preserves internal line breaks', () => {
    const parsed = voiceStructuredPromptSchema.parse({
      assetType: 'voice',
      script: 'Line one.\n\nLine two — with exact spacing.',
    });
    expect(parsed.isVerbatim).toBe(true);
    expect(parsed.script).toBe('Line one.\n\nLine two — with exact spacing.');
  });

  it('rejects unknown fields on every asset type (strict mode)', () => {
    expect(() =>
      canonicalStructuredPromptSchema.parse({
        assetType: 'image',
        cameraMovement: 'dolly in',
        subject: 'a cat',
      }),
    ).toThrow();

    expect(() =>
      canonicalStructuredPromptSchema.parse({
        assetType: 'music',
        camera: 'close-up',
        genre: 'jazz',
      }),
    ).toThrow();
  });

  it('rejects whitespace-only voice scripts', () => {
    expect(() =>
      voiceStructuredPromptSchema.parse({
        assetType: 'voice',
        script: '   \n\t  ',
      }),
    ).toThrow();
  });

  it('provides strict OpenRouter/OpenAI JSON schemas for every asset type', () => {
    for (const assetType of STRUCTURED_PROMPT_ASSET_TYPES) {
      const spec = getStructuredPromptJsonSchema(assetType);
      expect(spec.strict).toBe(true);
      expect(spec.schema.additionalProperties).toBe(false);
      const props = spec.schema.properties as Record<string, unknown>;
      const required = spec.schema.required as string[];
      expect(required).toEqual(Object.keys(props));
      expect(props.assetType).toEqual({ const: assetType, type: 'string' });
    }
  });
});
