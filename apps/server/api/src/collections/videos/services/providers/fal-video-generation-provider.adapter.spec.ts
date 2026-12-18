import {
  FalVideoGenerationProviderAdapter,
  prepareFalVideoDispatch,
} from '@api/collections/videos/services/providers/fal-video-generation-provider.adapter';
import type { FalService } from '@api/services/integrations/fal/services/fal.service';
import { FalSchemaFamily } from '@api/services/integrations/fal/services/fal-contract';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { BadRequestException } from '@nestjs/common';

describe('FalVideoGenerationProviderAdapter reviewed contracts', () => {
  it('refuses a reference image on a text-to-video endpoint instead of dropping it', () => {
    const params = {
      model: 'fal-ai/kling-video/v3/pro',
      modelEndpoint: 'fal-ai/kling-video/v3/pro/text-to-video',
      modelSchemaFamily: FalSchemaFamily.VIDEO_TEXT,
      modelInputSchema: {
        properties: { prompt: { type: 'string' } },
        required: ['prompt'],
      },
      prompt: 'a slow pan',
      promptParams: {},
      width: 1920,
      height: 1080,
    };
    expect(prepareFalVideoDispatch(params).input).toEqual({
      prompt: 'a slow pan',
    });
    expect(() =>
      prepareFalVideoDispatch({
        ...params,
        imageUrl: 'https://cdn.test/start.png',
      }),
    ).toThrow(BadRequestException);
  });
  it('uses the provider fixed image aspect before validating or pricing a Seedance request', () => {
    expect(
      prepareFalVideoDispatch({
        model: 'fal/bytedance/seedance-2.5/image-to-video',
        modelEndpoint: 'bytedance/seedance-2.5/image-to-video',
        modelSchemaFamily: FalSchemaFamily.VIDEO_IMAGE,
        modelInputSchema: {
          properties: {
            prompt: { type: 'string' },
            image_url: { type: 'string' },
            aspect_ratio: { type: 'string', const: 'auto', default: 'auto' },
          },
          required: ['image_url'],
        },
        prompt: 'a slow pan',
        imageUrl: 'https://cdn.test/start.png',
        promptParams: { aspect_ratio: '16:9' },
        width: 1920,
        height: 1080,
      }).input,
    ).toMatchObject({ aspect_ratio: 'auto' });
  });
  it('materializes Seedance defaults in the prepared input used for pricing', () => {
    expect(
      prepareFalVideoDispatch({
        model: 'fal/bytedance/seedance-2.5/text-to-video',
        modelEndpoint: 'bytedance/seedance-2.5/text-to-video',
        modelSchemaFamily: FalSchemaFamily.VIDEO_TEXT,
        modelInputSchema: {
          properties: {
            prompt: { type: 'string' },
            resolution: { type: 'string', default: '720p' },
            aspect_ratio: { type: 'string', default: 'auto' },
            generate_audio: { type: 'boolean', default: true },
            duration: { type: 'string', enum: ['auto', '5'], default: 'auto' },
          },
          required: ['prompt'],
        },
        prompt: 'a slow pan',
        promptParams: {},
        duration: 5,
        width: 1920,
        height: 1080,
      }).input,
    ).toEqual({
      prompt: 'a slow pan',
      resolution: '720p',
      aspect_ratio: 'auto',
      generate_audio: true,
      duration: '5',
    });
  });
  it('projects the actual Seedance editing coercion before any quote', () => {
    expect(
      prepareFalVideoDispatch({
        model: 'fal/bytedance/seedance-2.5/reference-to-video',
        modelEndpoint: 'bytedance/seedance-2.5/reference-to-video',
        modelSchemaFamily: FalSchemaFamily.VIDEO_REFERENCE,
        modelInputSchema: {
          properties: {
            prompt: { type: 'string' },
            resolution: { type: 'string' },
            aspect_ratio: { type: 'string' },
            duration: { type: 'string' },
            task: { type: 'string' },
            video_urls: { type: 'array', items: { type: 'string' } },
          },
        },
        prompt: 'edit the background',
        promptParams: {
          resolution: '720p',
          aspect_ratio: '16:9',
          task: 'editing',
          video_urls: ['https://cdn.test/reference.mp4'],
        },
        duration: 5,
        width: 1280,
        height: 720,
      }).input,
    ).toMatchObject({
      duration: 'auto',
      aspect_ratio: 'auto',
      task: 'editing',
    });
  });
  it('executes a reviewed image-to-video family through the contract adapter', async () => {
    const falService = {
      submitQueuedMedia: vi
        .fn()
        .mockResolvedValue('fal-request:model:request-1'),
    };
    const adapter = new FalVideoGenerationProviderAdapter(
      falService as unknown as FalService,
    );

    await adapter.generate({
      duration: 5,
      height: 1080,
      imageUrl: 'https://cdn.test/start.png',
      model: 'fal/fal-ai/modern-video/image-to-video',
      modelEndpoint: 'fal-ai/modern-video/image-to-video',
      modelInputSchema: {
        properties: {
          duration: { enum: ['5', '10'], type: 'string' },
          image_url: { type: 'string' },
          prompt: { type: 'string' },
          resolution: { type: 'string' },
        },
        required: ['prompt', 'image_url'],
        type: 'object',
      },
      modelSchemaFamily: FalSchemaFamily.VIDEO_IMAGE,
      prompt: 'slow camera push',
      promptParams: { prompt: 'old', resolution: '1080p' },
      width: 1920,
    });

    expect(falService.submitQueuedMedia).toHaveBeenCalledWith(
      'fal-ai/modern-video/image-to-video',
      {
        duration: '5',
        image_url: 'https://cdn.test/start.png',
        prompt: 'slow camera push',
        resolution: '1080p',
      },
      undefined,
      undefined,
    );
  });

  it('forwards a resolved BYOK apiKeyOverride to the Fal dispatch call (#5294)', async () => {
    const falService = {
      submitQueuedMedia: vi
        .fn()
        .mockResolvedValue('fal-request:model:request-1'),
    };
    const adapter = new FalVideoGenerationProviderAdapter(
      falService as unknown as FalService,
    );

    await adapter.generate({
      apiKeyOverride: 'org-fal-key',
      duration: 5,
      height: 1080,
      imageUrl: 'https://cdn.test/start.png',
      model: 'fal/fal-ai/modern-video/image-to-video',
      modelEndpoint: 'fal-ai/modern-video/image-to-video',
      prompt: 'slow camera push',
      promptParams: { prompt: 'old', resolution: '1080p' },
      width: 1920,
    });

    expect(falService.submitQueuedMedia).toHaveBeenCalledWith(
      'fal-ai/modern-video/image-to-video',
      expect.anything(),
      'org-fal-key',
      undefined,
    );
  });

  it.each([
    {
      endpoint: 'google/gemini-omni-flash/v1.2/text-to-video',
      expectedInput: {
        aspect_ratio: '9:16',
        duration: 8,
        prompt: 'a musician under neon lights',
        resolution: '720p',
      },
      promptParams: { aspect_ratio: '9:16', duration: 8 },
    },
    {
      endpoint: 'google/gemini-omni-flash/v1.2/text-to-video',
      expectedInput: {
        duration: 8,
        prompt: 'a musician under neon lights',
        resolution: '1080p',
      },
      promptParams: { duration: 8, resolution: '1080P' },
    },
    {
      endpoint: 'google/gemini-omni-flash/v1.2/text-to-video',
      expectedInput: {
        duration: 8,
        prompt: 'a musician under neon lights',
        resolution: '720p',
      },
      promptParams: { duration: 8, resolution: '8k' },
    },
    {
      endpoint: 'google/gemini-omni-flash/v1.2/image-to-video',
      expectedInput: {
        aspect_ratio: '9:16',
        duration: 8,
        image_url: 'https://cdn.test/start.png',
        prompt: 'a musician under neon lights',
        resolution: '720p',
      },
      promptParams: {
        aspect_ratio: '9:16',
        duration: 8,
        image_url: 'https://cdn.test/start.png',
      },
    },
    {
      endpoint: 'google/gemini-omni-flash/v1.2/reference-to-video',
      expectedInput: {
        aspect_ratio: '9:16',
        duration: 8,
        image_urls: [
          'https://cdn.test/start.png',
          'https://cdn.test/style.png',
        ],
        prompt: 'a musician under neon lights, cinematic dolly shot',
        resolution: '720p',
      },
      promptParams: {
        aspect_ratio: '9:16',
        duration: 8,
        image_url: 'https://cdn.test/start.png',
        image_urls: ['https://cdn.test/style.png'],
        prompt: 'a musician under neon lights, cinematic dolly shot',
      },
    },
  ])(
    'routes Gemini Omni Flash to $endpoint without inventing schema fields',
    async ({ endpoint, expectedInput, promptParams }) => {
      const falService = {
        submitQueuedMedia: vi
          .fn()
          .mockResolvedValue('fal-request:model:request-1'),
      };
      const adapter = new FalVideoGenerationProviderAdapter(
        falService as unknown as FalService,
      );

      await adapter.generate({
        duration: endpoint.endsWith('/image-to-video') ? 2 : 8,
        height: 1920,
        model: MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH,
        modelEndpoint: 'google/gemini-omni-flash/v1.2/text-to-video',
        prompt: 'a musician under neon lights',
        promptParams,
        width: 1080,
      });

      expect(falService.submitQueuedMedia).toHaveBeenCalledWith(
        endpoint,
        expectedInput,
        undefined,
        undefined,
      );
    },
  );

  it.each([
    {
      endpoint: 'minimax/h3-max/text-to-video',
      expectedInput: {
        aspect_ratio: '21:9',
        duration: 7,
        enable_safety_checker: true,
        prompt: 'a silver airship crossing the desert',
        prompt_expansion_mode: 'quality',
        resolution: '768P',
        seed: 42,
      },
      promptParams: {
        aspect_ratio: '21:9',
        duration: 7,
        prompt_expansion_mode: 'quality',
        resolution: '768P',
        seed: 42,
      },
    },
    {
      endpoint: 'minimax/h3-max/image-to-video',
      expectedInput: {
        duration: 12,
        enable_safety_checker: true,
        end_image_url: 'https://cdn.test/end.png',
        image_url: 'https://cdn.test/start.png',
        prompt: 'a silver airship crossing the desert',
        prompt_expansion_mode: 'balanced',
        resolution: '480P',
      },
      promptParams: {
        aspect_ratio: '9:16',
        duration: 12,
        end_image_url: 'https://cdn.test/end.png',
        image_url: 'https://cdn.test/start.png',
        prompt_expansion_mode: 'balanced',
        resolution: '480P',
      },
    },
    {
      endpoint: 'minimax/h3-max/text-to-video',
      expectedInput: {
        aspect_ratio: '16:9',
        duration: 10,
        enable_safety_checker: true,
        prompt: 'a silver airship crossing the desert',
        prompt_expansion_mode: 'balanced',
        resolution: '1080P',
      },
      promptParams: {
        duration: 10,
        resolution: '1080P',
      },
    },
  ])(
    'routes MiniMax H3 Max to $endpoint at $expectedInput.resolution',
    async ({ endpoint, expectedInput, promptParams }) => {
      const falService = {
        submitQueuedMedia: vi
          .fn()
          .mockResolvedValue('fal-request:model:request-1'),
      };
      const adapter = new FalVideoGenerationProviderAdapter(
        falService as unknown as FalService,
      );

      await adapter.generate({
        duration: 5,
        height: 1080,
        model: MODEL_KEYS.FAL_MINIMAX_H3_MAX,
        modelEndpoint: 'minimax/h3-max/text-to-video',
        prompt: 'a silver airship crossing the desert',
        promptParams,
        width: 1920,
      });

      expect(falService.submitQueuedMedia).toHaveBeenCalledWith(
        endpoint,
        expectedInput,
        undefined,
        undefined,
      );
    },
  );

  it.each([
    {
      name: 'text only',
      promptParams: { aspect_ratio: '21:9', duration: 45, resolution: '480p' },
      endpoint: 'kling/v4.5-preview/text-to-video',
      frames: { aspect_ratio: '21:9' },
      duration: 45,
      resolution: '480p',
    },
    {
      name: 'unsupported aspect ratio and resolution',
      promptParams: { aspect_ratio: '2:3', resolution: '4k' },
      endpoint: 'kling/v4.5-preview/text-to-video',
      frames: { aspect_ratio: '16:9' },
      duration: 10,
      resolution: '1080p',
    },
    {
      name: 'start and end frames',
      promptParams: {
        aspect_ratio: '16:9',
        end_image_url: 'https://example.com/end.png',
        image_url: 'https://example.com/start.png',
      },
      endpoint: 'kling/v4.5-preview/image-to-video',
      frames: {
        end_image_url: 'https://example.com/end.png',
        start_image_url: 'https://example.com/start.png',
      },
      duration: 10,
      resolution: '1080p',
    },
    {
      name: 'end frame only',
      promptParams: { end_image_url: 'https://example.com/end.png' },
      endpoint: 'kling/v4.5-preview/image-to-video',
      frames: { end_image_url: 'https://example.com/end.png' },
      duration: 10,
      resolution: '1080p',
    },
  ])(
    'prepares Kling 4.5 Preview for $name',
    ({ duration, endpoint, frames, promptParams, resolution }) => {
      expect(
        prepareFalVideoDispatch({
          duration: 10,
          height: 1080,
          model: MODEL_KEYS.FAL_KLING_V4_5_PREVIEW,
          modelEndpoint: 'kling/v4.5-preview/text-to-video',
          prompt: 'a man walks through frozen rain',
          promptParams,
          width: 1920,
        }),
      ).toEqual({
        endpoint,
        input: {
          ...frames,
          duration,
          enable_safety_checker: true,
          prompt: 'a man walks through frozen rain',
          resolution,
        },
      });
    },
  );

  it.each(['2K', '1080p', '4k', undefined])(
    'falls back MiniMax H3 Max unsupported resolution %s to the published 768P default',
    async (resolution) => {
      const falService = {
        submitQueuedMedia: vi
          .fn()
          .mockResolvedValue('fal-request:model:request-1'),
      };
      const adapter = new FalVideoGenerationProviderAdapter(
        falService as unknown as FalService,
      );

      await adapter.generate({
        duration: 5,
        height: 1080,
        model: MODEL_KEYS.FAL_MINIMAX_H3_MAX,
        modelEndpoint: 'minimax/h3-max/text-to-video',
        prompt: 'a silver airship crossing the desert',
        promptParams: resolution ? { resolution } : {},
        width: 1920,
      });

      expect(falService.submitQueuedMedia).toHaveBeenCalledWith(
        'minimax/h3-max/text-to-video',
        expect.objectContaining({
          resolution: '768P',
        }),
        undefined,
        undefined,
      );
    },
  );
  it.each(['2K', '4k', '1080p', undefined])(
    'prepares final normalized resolution %s and retains exactly that dispatch after admission',
    async (resolution) => {
      const params = {
        model: 'minimax/h3-max/text-to-video',
        prompt: 'a video',
        promptParams: { duration: 8, resolution },
        duration: 5,
        width: 1920,
        height: 1080,
      };
      const preparedFalDispatch = prepareFalVideoDispatch(params);
      expect(preparedFalDispatch).toMatchObject({
        endpoint: 'minimax/h3-max/text-to-video',
        input: {
          duration: 8,
          resolution: '768P',
          prompt_expansion_mode: 'balanced',
        },
      });
      const falService = {
        submitQueuedMedia: vi
          .fn()
          .mockResolvedValue('fal-request:fal-ai/video:request-1'),
      };
      const adapter = new FalVideoGenerationProviderAdapter(
        falService as never,
      );
      params.promptParams.resolution = '1080P';
      params.promptParams.duration = 10;
      await adapter.generate({ ...params, preparedFalDispatch });
      expect(falService.submitQueuedMedia).toHaveBeenCalledExactlyOnceWith(
        preparedFalDispatch.endpoint,
        preparedFalDispatch.input,
        undefined,
        undefined,
      );
      expect(preparedFalDispatch.input).toMatchObject({
        duration: 8,
        resolution: '768P',
      });
    },
  );

  it('prepares the schema-adapted actual duration before pricing instead of the original prompt parameter', () => {
    const plan = prepareFalVideoDispatch({
      model: 'fal/fal-ai/modern-video',
      modelEndpoint: 'fal-ai/modern-video',
      modelSchemaFamily: FalSchemaFamily.VIDEO_TEXT,
      modelInputSchema: {
        type: 'object',
        properties: {
          prompt: { type: 'string' },
          duration: { type: 'string', enum: ['5', '10'] },
        },
        required: ['prompt'],
      },
      duration: 5,
      promptParams: { duration: 10 },
      prompt: 'a video',
      width: 1920,
      height: 1080,
    });
    expect(plan.input.duration).toBe('5');
  });

  it('freezes reference-to-video destination before pricing', () => {
    const plan = prepareFalVideoDispatch({
      model: 'google/gemini-omni-flash/v1.2/text-to-video',
      prompt: 'a video',
      promptParams: {
        image_urls: ['https://cdn.test/a.png', 'https://cdn.test/b.png'],
        duration: 8,
      },
      width: 1920,
      height: 1080,
    });
    expect(plan.endpoint).toBe(
      'google/gemini-omni-flash/v1.2/reference-to-video',
    );
    expect(plan.input).toMatchObject({
      duration: 8,
      image_urls: ['https://cdn.test/a.png', 'https://cdn.test/b.png'],
    });
  });
});

describe('HeyGen Video 1 on fal', () => {
  const dispatch = (promptParams: Record<string, unknown>) =>
    prepareFalVideoDispatch({
      duration: 5,
      height: 1920,
      model: MODEL_KEYS.FAL_HEYGEN_VIDEO,
      modelEndpoint: 'heygen/heygen-video/text-to-video',
      prompt: 'a presenter explains the product',
      promptParams,
      width: 1080,
    });

  it('sends text to the text endpoint with the brief left unrewritten', () => {
    expect(
      dispatch({ aspect_ratio: '9:16', duration: 8, resolution: '1080P' }),
    ).toEqual({
      endpoint: 'heygen/heygen-video/text-to-video',
      input: {
        aspect_ratio: '9:16',
        duration: 8,
        prompt: 'a presenter explains the product',
        prompt_enhancement: 'disabled',
        resolution: '1080p',
      },
    });
  });

  it('falls back to 768p and 16:9 for values fal does not list', () => {
    expect(
      dispatch({ aspect_ratio: '5:4', resolution: '4k' }).input,
    ).toMatchObject({ aspect_ratio: '16:9', resolution: '768p' });
  });

  it('sends one first image to the image endpoint, which takes no aspect ratio', () => {
    const plan = dispatch({
      aspect_ratio: '9:16',
      image: 'https://cdn.test/start.png',
      seed: 7,
    });

    expect(plan.endpoint).toBe('heygen/heygen-video/image-to-video');
    expect(plan.input).toMatchObject({
      image_url: 'https://cdn.test/start.png',
      resolution: '768p',
      seed: 7,
    });
    expect(plan.input).not.toHaveProperty('aspect_ratio');
  });

  it('sends extra images or any clip to the reference endpoint', () => {
    const plan = dispatch({
      aspect_ratio: '1:1',
      image: 'https://cdn.test/start.png',
      reference_images: ['https://cdn.test/b.png'],
      reference_video_urls: ['https://cdn.test/clip.mp4'],
    });

    expect(plan).toEqual({
      endpoint: 'heygen/heygen-video/reference-to-video',
      input: expect.objectContaining({
        aspect_ratio: '1:1',
        reference_image_urls: [
          'https://cdn.test/start.png',
          'https://cdn.test/b.png',
        ],
        reference_video_urls: ['https://cdn.test/clip.mp4'],
      }),
    });
  });
});

describe('Muse Video 2 on fal', () => {
  const dispatch = (promptParams: Record<string, unknown>) =>
    prepareFalVideoDispatch({
      duration: 5,
      height: 720,
      model: MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
      modelEndpoint: 'meta/muse-video-2/text-to-video',
      prompt: 'a chef plates a dessert',
      promptParams,
      width: 1280,
    });

  it('sends text with only the fields fal lists', () => {
    expect(
      dispatch({
        aspect_ratio: '9:16',
        duration: 30,
        resolution: '1080p',
        seed: 7,
      }),
    ).toEqual({
      endpoint: 'meta/muse-video-2/text-to-video',
      input: {
        aspect_ratio: '9:16',
        duration: 30,
        prompt: 'a chef plates a dessert',
        resolution: '720p',
      },
    });
  });

  it('sends one image as the first frame', () => {
    const plan = dispatch({ image: 'https://cdn.test/start.png' });

    expect(plan.endpoint).toBe('meta/muse-video-2/image-to-video');
    expect(plan.input).toMatchObject({
      image_url: 'https://cdn.test/start.png',
    });
    expect(plan.input).not.toHaveProperty('reference_image_urls');
  });

  it('sends several images as references, each once', () => {
    const plan = dispatch({
      image: 'https://cdn.test/a.png',
      reference_images: ['https://cdn.test/a.png', 'https://cdn.test/b.png'],
    });

    expect(plan.endpoint).toBe('meta/muse-video-2/reference-to-video');
    expect(plan.input).toMatchObject({
      reference_image_urls: [
        'https://cdn.test/a.png',
        'https://cdn.test/b.png',
      ],
    });
    expect(plan.input).not.toHaveProperty('image_url');
  });

  it('dispatches native extension to continue-video with a single video_url', () => {
    const plan = dispatch({
      duration: 8,
      task: 'extension',
      video_urls: ['https://cdn.test/kling-clip.mp4'],
    });

    expect(plan).toEqual({
      endpoint: 'meta/muse-video-2/continue-video',
      input: {
        aspect_ratio: '16:9',
        duration: 8,
        prompt: 'a chef plates a dessert',
        resolution: '720p',
        video_url: 'https://cdn.test/kling-clip.mp4',
      },
    });
  });

  it('dispatches source-video edits to video-to-video and preserves vertical aspect ratio', () => {
    const plan = prepareFalVideoDispatch({
      duration: 6,
      height: 1280,
      model: MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
      modelEndpoint: 'meta/muse-video-2/text-to-video',
      prompt: 'Turn @Video1 into a snowy winter night',
      promptParams: {
        base_video: 'https://cdn.test/kling-vertical.mp4',
        reference_images: ['https://cdn.test/coat.png'],
        reference_video_urls: ['https://cdn.test/motion.mp4'],
      },
      width: 720,
    });

    expect(plan).toEqual({
      endpoint: 'meta/muse-video-2/video-to-video',
      input: {
        aspect_ratio: '9:16',
        duration: 6,
        prompt: 'Turn @Video1 into a snowy winter night',
        reference_image_urls: ['https://cdn.test/coat.png'],
        resolution: '720p',
        video_urls: [
          'https://cdn.test/kling-vertical.mp4',
          'https://cdn.test/motion.mp4',
        ],
      },
    });
  });
});

describe('Seedance 2.6 on fal', () => {
  const dispatch = (
    promptParams: Record<string, unknown>,
    overrides: { imageUrl?: string } = {},
  ) =>
    prepareFalVideoDispatch({
      duration: 5,
      height: 720,
      model: MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_6,
      modelEndpoint: 'bytedance/seedance-2.6/text-to-video',
      prompt: 'a whale passes a train window',
      promptParams,
      width: 1280,
      ...overrides,
    });

  it('sends text with a string duration and a fixed resolution', () => {
    expect(dispatch({ duration: 30, resolution: '4K', seed: 7 })).toEqual({
      endpoint: 'bytedance/seedance-2.6/text-to-video',
      input: {
        aspect_ratio: '16:9',
        duration: '30',
        generate_audio: true,
        prompt: 'a whale passes a train window',
        resolution: '4k',
      },
    });
    expect(
      dispatch({ generate_audio: false, resolution: '480p' }).input,
    ).toMatchObject({
      duration: '5',
      generate_audio: false,
      resolution: '720p',
    });
  });

  it('sends first and last frames to the image endpoint', () => {
    const plan = dispatch({
      aspect_ratio: '9:16',
      end_image_url: 'https://cdn.test/end.png',
      image_url: 'https://cdn.test/start.png',
      image_urls: ['https://cdn.test/start.png'],
    });

    expect(plan.endpoint).toBe('bytedance/seedance-2.6/image-to-video');
    expect(plan.input).toMatchObject({
      aspect_ratio: 'auto',
      end_image_url: 'https://cdn.test/end.png',
      image_url: 'https://cdn.test/start.png',
    });
    expect(plan.input).not.toHaveProperty('image_urls');
  });

  it('uses the request image as the first frame when nothing else names one', () => {
    expect(
      dispatch({}, { imageUrl: 'https://cdn.test/start.png' }),
    ).toMatchObject({
      endpoint: 'bytedance/seedance-2.6/image-to-video',
      input: { image_url: 'https://cdn.test/start.png' },
    });
  });

  it('sends reference images, even a single one, to the reference endpoint', () => {
    expect(
      dispatch(
        {
          aspect_ratio: '9:16',
          image_urls: ['https://cdn.test/a.png', 'https://cdn.test/b.png'],
        },
        { imageUrl: 'https://cdn.test/a.png' },
      ),
    ).toMatchObject({
      endpoint: 'bytedance/seedance-2.6/reference-to-video',
      input: {
        aspect_ratio: '9:16',
        image_urls: ['https://cdn.test/a.png', 'https://cdn.test/b.png'],
      },
    });
    expect(
      dispatch(
        { image_urls: ['https://cdn.test/a.png'] },
        { imageUrl: 'https://cdn.test/a.png' },
      ),
    ).toMatchObject({
      endpoint: 'bytedance/seedance-2.6/reference-to-video',
      input: { image_urls: ['https://cdn.test/a.png'] },
    });
  });

  it.each([
    ['a video reference', { video_urls: ['https://cdn.test/a.mp4'] }],
    ['an audio reference', { audio_urls: ['https://cdn.test/a.mp3'] }],
    [
      'a last frame without a first frame',
      { end_image_url: 'https://cdn.test/end.png' },
    ],
    [
      'a last frame with several images',
      {
        end_image_url: 'https://cdn.test/end.png',
        image_url: 'https://cdn.test/a.png',
        image_urls: ['https://cdn.test/b.png'],
      },
    ],
  ])('refuses %s instead of dropping it', (_label, promptParams) => {
    expect(() => dispatch(promptParams)).toThrow(BadRequestException);
  });
});
