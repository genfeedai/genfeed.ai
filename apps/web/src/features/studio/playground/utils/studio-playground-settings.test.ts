import {
  ContentTemplateKey,
  IngredientFormat,
  ModelProvider,
  RouterPriority,
} from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';
import { buildBaseGenerationPayload } from './generation-payloads';
import {
  buildStudioPromptData,
  getDefaultStudioPlaygroundSettings,
  getStudioAspectRatios,
  getStudioDurations,
  getStudioResolutions,
  resolveAspectDimensions,
  resolveIngredientFormat,
  resolveModelKey,
  STUDIO_ASPECT_RATIOS,
} from './studio-playground-settings';

describe('resolveAspectDimensions', () => {
  it('keeps the long edge and derives the short edge', () => {
    expect(resolveAspectDimensions('16:9', 1024)).toEqual({
      height: 576,
      width: 1024,
    });
    expect(resolveAspectDimensions('9:16', 1024)).toEqual({
      height: 1024,
      width: 576,
    });
    expect(resolveAspectDimensions('1:1', 1024)).toEqual({
      height: 1024,
      width: 1024,
    });
  });

  it('snaps derived edges to a multiple of 8', () => {
    const { height, width } = resolveAspectDimensions('4:5', 1024);

    expect(height).toBe(1024);
    expect(width % 8).toBe(0);
  });

  it('falls back to a square for an unparseable ratio', () => {
    expect(resolveAspectDimensions('nonsense', 1024)).toEqual({
      height: 1024,
      width: 1024,
    });
  });
});

describe('resolveIngredientFormat', () => {
  it('classifies orientation from the ratio', () => {
    expect(resolveIngredientFormat('16:9')).toBe(IngredientFormat.LANDSCAPE);
    expect(resolveIngredientFormat('9:16')).toBe(IngredientFormat.PORTRAIT);
    expect(resolveIngredientFormat('1:1')).toBe(IngredientFormat.SQUARE);
  });
});

describe('getDefaultStudioPlaygroundSettings', () => {
  it('turns brand enrichment on by default for every type', () => {
    for (const type of [
      'image',
      'video',
      'music',
      'avatar',
      'voice',
    ] as const) {
      expect(getDefaultStudioPlaygroundSettings(type).brandingMode).toBe(
        'brand',
      );
    }
  });

  it('gives image a square 1K default with a single output', () => {
    const settings = getDefaultStudioPlaygroundSettings('image');

    expect(settings).toMatchObject({
      aspectRatio: '1:1',
      outputs: 1,
      prioritize: RouterPriority.BALANCED,
      resolution: '1K',
    });
    expect(settings.duration).toBeUndefined();
  });

  it('gives video a widescreen default with a duration', () => {
    const settings = getDefaultStudioPlaygroundSettings('video');

    expect(settings.aspectRatio).toBe('16:9');
    expect(settings.resolution).toBe('720p');
    expect(settings.duration).toBe(5);
  });

  it('leaves music duration unresolved in Auto', () => {
    expect(
      getDefaultStudioPlaygroundSettings('music').duration,
    ).toBeUndefined();
  });
});

describe('option lists', () => {
  it('offers the full aspect ladder to image and video only', () => {
    expect(getStudioAspectRatios('image')).toEqual(STUDIO_ASPECT_RATIOS);
    expect(getStudioAspectRatios('video')).toEqual(STUDIO_ASPECT_RATIOS);
    expect(getStudioAspectRatios('music')).toEqual([]);
  });

  it('offers pixel tiers to image and named tiers to video', () => {
    expect(
      getStudioResolutions('image').map((option) => option.value),
    ).toContain('2K');
    expect(
      getStudioResolutions('video', 'bytedance/seedance-2.5').map(
        (option) => option.value,
      ),
    ).toEqual(['480p', '720p']);
    expect(
      getStudioResolutions('video', 'fal/minimax/h3-max/text-to-video').map(
        (option) => option.value,
      ),
    ).toEqual(['480P', '768P', '1080P']);
    expect(getStudioResolutions('voice')).toEqual([]);
  });

  it('puts GPT Image OpenAPI quality bands on the same Resolution control', () => {
    expect(
      getStudioResolutions('image', 'openai/gpt-image-2.5-flare').map(
        (option) => option.value,
      ),
    ).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'auto']);
    expect(
      getStudioResolutions('image', 'openai/gpt-image-2').map(
        (option) => option.value,
      ),
    ).toEqual(['low', 'medium', 'high', 'auto']);
  });

  it('waits for an explicit video model instead of posting an illegal generic resolution', () => {
    expect(getStudioResolutions('video')).toEqual([]);
  });

  it('offers durations only where the provider bills by length', () => {
    expect(getStudioDurations('video').length).toBeGreaterThan(0);
    expect(getStudioDurations('music')).toEqual([]);
    expect(getStudioDurations('image')).toEqual([]);
  });
});

describe('buildStudioPromptData', () => {
  it('carries every Look field into the prompt schema', () => {
    const settings = {
      ...getDefaultStudioPlaygroundSettings('image'),
      blacklist: ['watermark'],
      camera: 'macro',
      lighting: 'golden hour',
      modelKey: 'flux-dev',
      mood: 'serene',
      scene: 'rooftop',
      style: 'cinematic',
      tags: ['launch'],
    };

    const promptData = buildStudioPromptData({
      brandId: 'brand-1',
      promptText: 'A product on marble',
      settings,
      type: 'image',
    });

    expect(promptData).toMatchObject({
      autoSelectModel: false,
      blacklist: ['watermark'],
      brand: 'brand-1',
      brandingMode: 'brand',
      camera: 'macro',
      isBrandingEnabled: true,
      isValid: true,
      lighting: 'golden hour',
      models: ['flux-dev'],
      mood: 'serene',
      scene: 'rooftop',
      style: 'cinematic',
      tags: ['launch'],
      text: 'A product on marble',
    });
  });

  it.each([
    {
      expected: { headline: 'Back to work', logo: true },
      layer: { brandLayerHeadline: '  Back to work ', brandLayerLogo: true },
      type: 'image',
    },
    {
      expected: { logo: true },
      layer: { brandLayerHeadline: '   ', brandLayerLogo: true },
      type: 'image',
    },
    {
      expected: undefined,
      layer: { brandLayerHeadline: '', brandLayerLogo: false },
      type: 'image',
    },
    {
      expected: undefined,
      layer: { brandLayerHeadline: 'Back to work', brandLayerLogo: true },
      type: 'video',
    },
  ] as const)(
    'asks for $expected on $type with $layer',
    ({ expected, layer, type }) => {
      const promptData = buildStudioPromptData({
        brandId: 'brand-1',
        promptText: 'A product on marble',
        settings: { ...getDefaultStudioPlaygroundSettings(type), ...layer },
        type,
      });

      expect(promptData.brandLayer).toEqual(expected);
    },
  );

  it('marks auto routing when no explicit model is picked', () => {
    const promptData = buildStudioPromptData({
      brandId: 'brand-1',
      promptText: 'anything',
      settings: getDefaultStudioPlaygroundSettings('image'),
      type: 'image',
    });

    expect(promptData.autoSelectModel).toBe(true);
    expect(promptData.models).toEqual([]);
  });

  it('derives dimensions and format from aspect ratio and resolution', () => {
    const promptData = buildStudioPromptData({
      brandId: 'brand-1',
      promptText: 'anything',
      settings: {
        ...getDefaultStudioPlaygroundSettings('image'),
        aspectRatio: '16:9',
        resolution: '2K',
      },
      type: 'image',
    });

    expect(promptData.width).toBe(2048);
    expect(promptData.height).toBe(1152);
    expect(promptData.format).toBe(IngredientFormat.LANDSCAPE);
  });

  it('submits sound for the logical Kling model and preserves its hidden saved key', () => {
    const settings = {
      ...getDefaultStudioPlaygroundSettings('video'),
      modelKey: 'fal/kling/v4.5-preview/text-to-video',
      speech: 'Come aboard.',
    };
    expect(
      buildStudioPromptData({
        brandId: 'brand',
        promptText: 'A boat',
        type: 'video',
        settings,
      }),
    ).toMatchObject({ isAudioEnabled: true, speech: 'Come aboard.' });
    const saved = { ...settings, modelKey: 'kwaivgi/kling-v4.5-preview' };
    expect(
      resolveModelKey(
        saved,
        [{ key: 'other' }, { key: settings.modelKey }] as never,
        true,
      ),
    ).toBe(saved.modelKey);
  });
  it('submits native sound on a registry video without a mute switch', () => {
    const key = 'kwaivgi/kling-v4.5-preview';
    expect(
      buildStudioPromptData({
        brandId: 'brand',
        promptText: 'A boat',
        type: 'video',
        settings: {
          ...getDefaultStudioPlaygroundSettings('video'),
          modelKey: key,
          speech: 'Come aboard.',
        },
        models: [
          {
            key,
            provider: ModelProvider.REPLICATE,
            hasSpeech: true,
            hasAudioToggle: false,
            defaultResolution: '1080p',
            resolutions: ['480p', '1080p'],
          },
        ],
      }),
    ).toMatchObject({
      isAudioEnabled: true,
      speech: 'Come aboard.',
      resolution: '1080p',
    });
  });

  it('drops resolution for auto-routed video and normalizes a stale explicit value', () => {
    const auto = buildStudioPromptData({
      brandId: 'brand-1',
      promptText: 'A product reveal',
      settings: getDefaultStudioPlaygroundSettings('video'),
      type: 'video',
    });
    expect(auto.resolution).toBeUndefined();

    const explicit = buildStudioPromptData({
      brandId: 'brand-1',
      promptText: 'A product reveal',
      settings: {
        ...getDefaultStudioPlaygroundSettings('video'),
        modelKey: 'bytedance/seedance-2.5',
        resolution: 'illegal-stale-value',
      },
      type: 'video',
    });
    expect(explicit.resolution).toBe('720p');
  });

  it('is invalid without prompt text', () => {
    expect(
      buildStudioPromptData({
        brandId: 'brand-1',
        promptText: '   ',
        settings: getDefaultStudioPlaygroundSettings('image'),
        type: 'image',
      }).isValid,
    ).toBe(false);
  });

  it('stays valid for avatar when speech carries the script', () => {
    const promptData = buildStudioPromptData({
      brandId: 'brand-1',
      promptText: '',
      settings: {
        ...getDefaultStudioPlaygroundSettings('avatar'),
        avatarPhotoUrl: 'https://cdn.genfeed.test/portrait.png',
        speech: 'Hello from Genfeed',
        voiceId: 'voice-1',
      },
      type: 'avatar',
    });

    expect(promptData.isValid).toBe(true);
    // `avatarId` on the avatar endpoint means a HeyGen catalog id we never
    // hold; Genfeed portraits travel as `photoUrl` instead.
    expect(promptData.avatarId).toBeUndefined();
    expect(promptData.voiceId).toBe('voice-1');
  });
});

describe('studio prompt data feeding the Genfeed enrichment payload', () => {
  it('restores template + brand enrichment that the agent path drops', () => {
    const promptData = buildStudioPromptData({
      brandId: 'brand-1',
      promptText: 'A founder at a desk',
      settings: {
        ...getDefaultStudioPlaygroundSettings('image'),
        mood: 'confident',
        promptTemplate: 'product-photo',
        style: 'editorial',
      },
      type: 'image',
    });

    const payload = buildBaseGenerationPayload(
      promptData,
      'flux-dev',
      'brand-1',
    );

    expect(payload).toMatchObject({
      brand: 'brand-1',
      brandingMode: 'brand',
      isBrandingEnabled: true,
      mood: 'confident',
      promptTemplate: ContentTemplateKey.IMAGE_PRODUCT,
      style: 'editorial',
      useTemplate: true,
    });
  });

  it('honours brand enrichment switched off', () => {
    const promptData = buildStudioPromptData({
      brandId: 'brand-1',
      promptText: 'A founder at a desk',
      settings: {
        ...getDefaultStudioPlaygroundSettings('image'),
        brandingMode: 'off',
      },
      type: 'image',
    });

    const payload = buildBaseGenerationPayload(
      promptData,
      'flux-dev',
      'brand-1',
    );

    expect(payload.brandingMode).toBe('off');
    expect(payload.isBrandingEnabled).toBe(false);
  });

  it('never claims enrichment on a type whose payload cannot carry it', () => {
    // Music, avatar, and voice reach their providers without the brand
    // fields, so an enabled Brand switch there would be a lie.
    const promptData = buildStudioPromptData({
      brandId: 'brand-1',
      promptText: 'Lo-fi loop',
      settings: {
        ...getDefaultStudioPlaygroundSettings('music'),
        brandingMode: 'brand',
      },
      type: 'music',
    });

    expect(promptData.isBrandingEnabled).toBe(false);
  });
});
