import { RouterPriority } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import {
  buildStudioAutoGenerationQuoteRequest,
  buildStudioGenerationQuoteRequest,
} from '@genfeedai/pricing';
import { describe, expect, it } from 'vitest';
import {
  buildBaseGenerationPayload,
  buildImagePayload,
} from '@/features/studio/playground/utils/generation-payloads';
import {
  buildStudioPromptData,
  getDefaultStudioPlaygroundSettings,
} from '@/features/studio/playground/utils/studio-playground-settings';

const imageSettings = getDefaultStudioPlaygroundSettings('image');
const videoSettings = getDefaultStudioPlaygroundSettings('video');

describe('buildStudioGenerationQuoteRequest', () => {
  it('asks the server to quote the exact dimensions Studio submits', () => {
    const key = MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_4_5;
    const settings = {
      ...imageSettings,
      aspectRatio: '9:16',
      modelKey: key,
      outputs: 2,
      resolution: '2K',
    };
    const promptData = buildStudioPromptData({
      brandId: 'brand-1',
      promptText: 'A product',
      settings,
      type: 'image',
    });
    const payload = buildImagePayload(
      buildBaseGenerationPayload(promptData, key, 'brand-1'),
      promptData,
    );

    const request = buildStudioGenerationQuoteRequest({
      aspectRatio: settings.aspectRatio,
      height: promptData.height,
      modelKey: key,
      outputs: promptData.outputs,
      resolution: promptData.resolution,
      type: 'image',
      width: promptData.width,
    });

    expect(request).toMatchObject({
      category: 'image',
      height: payload.height,
      modelKey: key,
      outputs: payload.outputs,
      width: payload.width,
    });
  });

  it('never quotes Auto image or a type the server does not price', () => {
    for (const modelKey of [undefined, '', 'auto', '__auto_model__'])
      expect(
        buildStudioGenerationQuoteRequest({
          modelKey,
          type: 'image',
        }),
      ).toBeNull();
    expect(
      buildStudioGenerationQuoteRequest({
        modelKey: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
        type: 'avatar',
      }),
    ).toBeNull();
  });

  it('quotes music through the existing tariff, including Auto as the registry default', () => {
    expect(
      buildStudioGenerationQuoteRequest({
        modelKey: MODEL_KEYS.FAL_LYRIA3_PRO,
        outputs: 2,
        type: 'music',
      }),
    ).toEqual({
      category: 'music',
      modelKey: MODEL_KEYS.FAL_LYRIA3_PRO,
      outputs: 2,
    });
    expect(
      buildStudioGenerationQuoteRequest({
        duration: 30,
        modelKey: MODEL_KEYS.FAL_ELEVENLABS_MUSIC,
        outputs: 1,
        type: 'music',
      }),
    ).toEqual({
      category: 'music',
      duration: 30,
      modelKey: MODEL_KEYS.FAL_ELEVENLABS_MUSIC,
      outputs: 1,
    });
    expect(
      buildStudioGenerationQuoteRequest({
        modelKey: '__auto_model__',
        outputs: 1,
        type: 'music',
      }),
    ).toEqual({ category: 'music', outputs: 1 });
  });

  it('quotes the submitted draft resolution of a registry-only video', () => {
    expect(
      buildStudioGenerationQuoteRequest({
        duration: 10,
        isAudioEnabled: true,
        modelKey: 'kwaivgi/kling-v4.5-preview',
        resolution: '480p',
        type: 'video',
      }),
    ).toMatchObject({ resolution: '480p', duration: 10, isAudioEnabled: true });
  });

  it('quotes a video as one clip at the submitted resolution', () => {
    const request = buildStudioGenerationQuoteRequest({
      duration: 8,
      modelKey: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
      outputs: 4,
      resolution: 'not-a-resolution',
      type: 'video',
    });
    expect(request).toMatchObject({
      category: 'video',
      duration: 8,
      outputs: 1,
    });
    expect(videoSettings.outputs).toBeDefined();
  });

  it('quotes an image edit with outputs and no quality selector', () => {
    expect(
      buildStudioGenerationQuoteRequest({
        modelKey: MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5,
        outputs: 3,
        resolution: '1K',
        type: 'image-edit',
        referenceUrls: ['https://example.com/source.png'],
        editSize: 'source',
      }),
    ).toEqual({
      category: 'image-edit',
      referenceUrls: ['https://example.com/source.png'],
      editSize: 'source',
      modelKey: MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5,
      outputs: 3,
    });
  });

  it('sends the native resolution for FLUX.3 instead of a quality tier', () => {
    expect(
      buildStudioGenerationQuoteRequest({
        modelKey: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE,
        outputs: 1,
        resolution: '1k',
        type: 'image',
      }),
    ).toMatchObject({ resolution: '1k' });
  });
});

describe('buildStudioAutoGenerationQuoteRequest', () => {
  it('asks the server to route an Auto image from the prompt and quote it', () => {
    expect(
      buildStudioAutoGenerationQuoteRequest({
        aspectRatio: '9:16',
        outputs: 2,
        prioritize: RouterPriority.QUALITY,
        prompt: '  A product on a table  ',
        type: 'image',
      }),
    ).toEqual({
      aspectRatio: '9:16',
      category: 'image',
      outputs: 2,
      prioritize: RouterPriority.QUALITY,
      prompt: 'A product on a table',
    });
  });

  it('routes an Auto video with its duration and a single output', () => {
    expect(
      buildStudioAutoGenerationQuoteRequest({
        duration: 5,
        outputs: 3,
        prompt: 'A drone shot',
        type: 'video',
      }),
    ).toEqual({ category: 'video', duration: 5, prompt: 'A drone shot' });
  });

  it('lets the server resolve the editing default without a prompt', () => {
    expect(
      buildStudioAutoGenerationQuoteRequest({
        aspectRatio: '1:1',
        outputs: 1,
        prompt: '',
        type: 'image-edit',
      }),
    ).toEqual({ category: 'image-edit', outputs: 1 });
  });

  it.each([
    ['an image', 'image'],
    ['a video', 'video'],
  ] as const)('cannot route %s without a prompt', (_label, type) => {
    expect(
      buildStudioAutoGenerationQuoteRequest({ prompt: '   ', type }),
    ).toBeNull();
  });

  it.each(['music', 'voice', 'avatar'] as const)(
    'does not route %s',
    (type) => {
      expect(
        buildStudioAutoGenerationQuoteRequest({ prompt: 'Hello', type }),
      ).toBeNull();
    },
  );
});
