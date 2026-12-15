import happyWanOpenapi from '@api/services/prompt-builder/builders/replicate/fixtures/alibaba-happywan.schema.json';
import type { PromptBuilderParams } from '@api/services/prompt-builder/interfaces/prompt-builder-params.interface';
import { ErrorCode, ModelCategory, ModelProvider } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { asConfigService } from '@libs/config/config.mock';
import type { ConfigService } from '@libs/config/config.service';
import { HttpException, HttpStatus } from '@nestjs/common';
import { ReplicateVideoBuilder } from './replicate-video.builder';

function expectRequiredFieldValidation(
  act: () => unknown,
  field: string,
): HttpException {
  let thrown: unknown;
  try {
    act();
  } catch (error: unknown) {
    thrown = error;
  }

  expect(thrown).toBeInstanceOf(HttpException);
  const httpError = thrown as HttpException;
  expect(httpError.getStatus()).toBe(HttpStatus.BAD_REQUEST);
  expect(httpError.getResponse()).toEqual(
    expect.objectContaining({
      code: ErrorCode.VALIDATION_FAILED,
      detail: expect.stringContaining(field),
      status: HttpStatus.BAD_REQUEST,
      title: 'Validation failed',
      validationErrors: expect.arrayContaining([
        expect.objectContaining({
          field,
          message: expect.stringContaining(field),
        }),
      ]),
    }),
  );
  return httpError;
}

function createConfigService(isDev = false): ConfigService {
  return asConfigService({
    get: vi.fn(),
    isDevelopment: isDev,
  });
}

const happyWanInputSchema = happyWanOpenapi.components.schemas.Input as Record<
  string,
  unknown
>;

describe('ReplicateVideoBuilder', () => {
  let builder: ReplicateVideoBuilder;
  let configService: ConfigService;

  beforeEach(() => {
    configService = createConfigService(false);
    builder = new ReplicateVideoBuilder(configService);
  });

  it('should be defined', () => {
    expect(builder).toBeDefined();
  });

  describe('getProvider', () => {
    it('should return REPLICATE', () => {
      expect(builder.getProvider()).toBe(ModelProvider.REPLICATE);
    });
  });

  describe('getSupportedModels', () => {
    it('should include Sora models', () => {
      const models = builder.getSupportedModels();
      expect(models).toContain(MODEL_KEYS.REPLICATE_OPENAI_SORA_2);
      expect(models).toContain(MODEL_KEYS.REPLICATE_OPENAI_SORA_2_PRO);
    });

    it('should include Veo models', () => {
      const models = builder.getSupportedModels();
      expect(models).toContain(MODEL_KEYS.REPLICATE_GOOGLE_VEO_2);
      expect(models).toContain(MODEL_KEYS.REPLICATE_GOOGLE_VEO_3);
      expect(models).toContain(MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1);
      expect(models).toContain(MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_FAST);
    });

    it('should include Kling models', () => {
      const models = builder.getSupportedModels();
      expect(models).toContain(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_1);
      expect(models).toContain(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_VIDEO);
      expect(models).toContain(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_AVATAR_V2);
    });

    it('should include MiniMax H3', () => {
      expect(builder.getSupportedModels()).toContain(
        MODEL_KEYS.REPLICATE_MINIMAX_H3,
      );
    });

    it('should include MiniMax H3 Lite and Highspeed', () => {
      const models = builder.getSupportedModels();
      expect(models).toContain(MODEL_KEYS.REPLICATE_MINIMAX_H3_LITE);
      expect(models).toContain(MODEL_KEYS.REPLICATE_MINIMAX_H3_HIGHSPEED);
    });

    it('should include Hailuo 2.3 Fast', () => {
      expect(builder.getSupportedModels()).toContain(
        MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
      );
    });
  });

  describe('buildPrompt - Hailuo 2.3 Fast', () => {
    const baseParams: PromptBuilderParams = {
      height: 1080,
      modelCategory: ModelCategory.VIDEO,
      prompt: 'A cinematic product reveal',
      width: 1920,
    };
    const firstFrame = 'https://cdn.example.com/first-frame.jpg';

    it('maps a valid first-frame reference onto first_frame_image', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
        { ...baseParams, references: [firstFrame] },
        'A cinematic product reveal',
      );

      expect(result).toEqual(
        expect.objectContaining({
          duration: 6,
          first_frame_image: firstFrame,
          prompt: 'A cinematic product reveal',
        }),
      );
      expect(result).not.toHaveProperty('image');
    });

    it('rejects a missing first-frame image with a named 4xx validation error', () => {
      expectRequiredFieldValidation(
        () =>
          builder.buildPrompt(
            MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
            baseParams,
            'A cinematic product reveal',
          ),
        'first_frame_image',
      );
    });

    it('dispatches the 768p default when the request omits a resolution', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
        { ...baseParams, references: [firstFrame] },
        'A cinematic product reveal',
      );

      expect(result).toEqual(
        expect.objectContaining({ duration: 6, resolution: '768p' }),
      );
    });

    it('keeps an explicit resolution', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
        { ...baseParams, references: [firstFrame], resolution: '1080p' },
        'A cinematic product reveal',
      );

      expect(result).toEqual(expect.objectContaining({ resolution: '1080p' }));
    });

    it('rejects an empty first-frame image with a named 4xx validation error', () => {
      expectRequiredFieldValidation(
        () =>
          builder.buildPrompt(
            MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
            { ...baseParams, references: ['   '] },
            'A cinematic product reveal',
          ),
        'first_frame_image',
      );
    });

    it('rejects a non-URI first-frame image with a named 4xx validation error', () => {
      expectRequiredFieldValidation(
        () =>
          builder.buildPrompt(
            MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
            { ...baseParams, references: ['local-frame.jpg'] },
            'A cinematic product reveal',
          ),
        'first_frame_image',
      );
    });
  });

  describe('buildPrompt - MiniMax H3 Lite and Highspeed', () => {
    const baseParams: PromptBuilderParams = {
      height: 1080,
      modelCategory: ModelCategory.VIDEO,
      prompt: 'test',
      width: 1920,
    };

    it.each([
      [undefined, '768P'],
      ['480p', '480P'],
      ['768P', '768P'],
      ['2K', '768P'],
    ])('maps Lite resolution %s onto %s', (requested, expected) => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_MINIMAX_H3_LITE,
        { ...baseParams, resolution: requested },
        'A cinematic product reveal',
      );

      expect(result).toEqual({
        duration: 5,
        prompt: 'A cinematic product reveal',
        ratio: '16:9',
        reference_audio_urls: [],
        reference_image_urls: [],
        reference_video_urls: [],
        resolution: expected,
      });
    });

    it('sends Lite a concrete ratio next to a first frame because its enum has no adaptive', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_MINIMAX_H3_LITE,
        { ...baseParams, references: ['start.jpg'] },
        'Animate the start frame',
      );

      expect(result).toMatchObject({
        first_frame_image: 'start.jpg',
        ratio: '16:9',
        resolution: '768P',
      });
    });

    it('sends Highspeed a concrete ratio and no resolution for text-to-video', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_MINIMAX_H3_HIGHSPEED,
        { ...baseParams, resolution: '2K' },
        'Generate a video',
      );

      expect(result).toEqual({
        duration: 5,
        prompt: 'Generate a video',
        ratio: '16:9',
        reference_audio_urls: [],
        reference_image_urls: [],
        reference_video_urls: [],
      });
    });

    it('sends Highspeed no resolution and adaptive ratio next to a first frame', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_MINIMAX_H3_HIGHSPEED,
        { ...baseParams, resolution: '2K', references: ['start.jpg'] },
        'Animate the start frame',
      );

      expect(result).toEqual({
        duration: 5,
        first_frame_image: 'start.jpg',
        prompt: 'Animate the start frame',
        ratio: 'adaptive',
        reference_audio_urls: [],
        reference_image_urls: [],
        reference_video_urls: [],
      });
    });
  });

  describe('buildPrompt - MiniMax H3', () => {
    const baseParams: PromptBuilderParams = {
      height: 1080,
      modelCategory: ModelCategory.VIDEO,
      prompt: 'test',
      width: 1920,
    };

    it('should build the provider default 2K text-to-video input', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_MINIMAX_H3,
        baseParams,
        'A cinematic product reveal',
      );

      expect(result).toEqual({
        duration: 5,
        prompt: 'A cinematic product reveal',
        ratio: '16:9',
        reference_audio_urls: [],
        reference_image_urls: [],
        reference_video_urls: [],
        resolution: '2K',
      });
    });

    it('preserves the ordered audio array ahead of the legacy single URL', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_MINIMAX_H3,
        {
          ...baseParams,
          audioReferences: ['voice-b.mp3', 'recording-a.wav'],
          audioUrl: 'legacy.mp3',
        },
        'Synthetic audio conditioning',
      );
      expect(result.reference_audio_urls).toEqual([
        'voice-b.mp3',
        'recording-a.wav',
      ]);
    });

    it('sends the start image as a reference image when audio is attached', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_MINIMAX_H3,
        {
          ...baseParams,
          audioReferences: ['voice.mp3'],
          references: ['start.jpg', 'extra.jpg'],
        },
        'Narrate the product reveal',
      );

      expect(result).toEqual({
        duration: 5,
        prompt: 'Narrate the product reveal',
        ratio: '16:9',
        reference_audio_urls: ['voice.mp3'],
        reference_image_urls: ['start.jpg', 'extra.jpg'],
        reference_video_urls: [],
        resolution: '2K',
      });
    });

    it('should map first/end frames and bounded multimodal references', () => {
      const references = Array.from(
        { length: 12 },
        (_, index) => `reference-${index + 1}.jpg`,
      );
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_MINIMAX_H3,
        {
          ...baseParams,
          duration: 30,
          endFrame: 'last-frame.jpg',
          references,
          resolution: '768p',
          video: 'reference.mp4',
        },
        'Animate the product consistently',
      );

      expect(result).toEqual({
        duration: 15,
        first_frame_image: references[0],
        last_frame_image: 'last-frame.jpg',
        prompt: 'Animate the product consistently',
        ratio: 'adaptive',
        reference_audio_urls: [],
        reference_image_urls: references.slice(1, 10),
        reference_video_urls: ['reference.mp4'],
        resolution: '768P',
      });
    });
  });

  describe('buildPrompt - Sora 2', () => {
    const baseParams: PromptBuilderParams = {
      modelCategory: ModelCategory.VIDEO,
      prompt: 'A sunset over the ocean',
    };

    it('should build Sora 2 prompt', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_OPENAI_SORA_2,
        baseParams,
        'A sunset over the ocean',
      );

      expect(result).toHaveProperty('prompt', 'A sunset over the ocean');
      expect(result).toHaveProperty('aspect_ratio');
      expect(result).toHaveProperty('seconds');
    });

    it('should include reference image', () => {
      const params = {
        ...baseParams,
        references: ['https://example.com/ref.jpg'],
      };
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_OPENAI_SORA_2,
        params,
        'test',
      );

      expect(result).toHaveProperty(
        'input_reference',
        'https://example.com/ref.jpg',
      );
    });
  });

  describe('buildPrompt - Sora 2 Pro', () => {
    const baseParams: PromptBuilderParams = {
      modelCategory: ModelCategory.VIDEO,
      prompt: 'test',
    };

    it('should build with default resolution', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_OPENAI_SORA_2_PRO,
        baseParams,
        'test',
      );

      expect(result).toHaveProperty('resolution', 'standard');
    });

    it('should accept "high" resolution', () => {
      const params = { ...baseParams, resolution: 'high' };
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_OPENAI_SORA_2_PRO,
        params,
        'test',
      );

      expect(result).toHaveProperty('resolution', 'high');
    });

    it('should fallback invalid resolution to standard', () => {
      const params = { ...baseParams, resolution: 'ultra' };
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_OPENAI_SORA_2_PRO,
        params,
        'test',
      );

      expect(result).toHaveProperty('resolution', 'standard');
    });
  });

  describe('buildPrompt - Veo 2', () => {
    const baseParams: PromptBuilderParams = {
      modelCategory: ModelCategory.VIDEO,
      prompt: 'test',
    };

    it('should build with defaults', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_GOOGLE_VEO_2,
        baseParams,
        'A dancing robot',
      );

      expect(result).toMatchObject({
        duration: 5,
        prompt: 'A dancing robot',
        seed: -1,
      });
    });

    it('should include image reference', () => {
      const params = { ...baseParams, references: ['ref.jpg'] };
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_GOOGLE_VEO_2,
        params,
        'test',
      );

      expect(result).toHaveProperty('image', 'ref.jpg');
    });
  });

  describe('buildPrompt - Veo 3', () => {
    const baseParams: PromptBuilderParams = {
      modelCategory: ModelCategory.VIDEO,
      prompt: 'test',
    };

    it('should build with audio generation enabled by default', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_GOOGLE_VEO_3,
        baseParams,
        'test',
      );

      expect(result).toHaveProperty('generate_audio', true);
      expect(result).toHaveProperty('duration', 8);
      expect(result).toHaveProperty('resolution', '720p');
    });

    it('should respect isAudioEnabled flag', () => {
      const params = { ...baseParams, isAudioEnabled: false };
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_GOOGLE_VEO_3,
        params,
        'test',
      );

      expect(result).toHaveProperty('generate_audio', false);
    });

    it('should include negative prompt from blacklist', () => {
      const params = { ...baseParams, blacklist: ['nsfw', 'violence'] };
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_GOOGLE_VEO_3,
        params,
        'test',
      );

      expect(result).toHaveProperty('negative_prompt', 'nsfw,violence');
    });
  });

  describe('buildPrompt - Veo 3.1', () => {
    const baseParams: PromptBuilderParams = {
      modelCategory: ModelCategory.VIDEO,
      prompt: 'test',
    };

    it('should default resolution to 1080p in production', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1,
        baseParams,
        'test',
      );

      expect(result).toHaveProperty('resolution', '1080p');
    });

    it('should default resolution to 720p in development', () => {
      const devBuilder = new ReplicateVideoBuilder(createConfigService(true));
      const result = devBuilder.buildPrompt(
        MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1,
        baseParams,
        'test',
      );

      expect(result).toHaveProperty('resolution', '720p');
    });

    it('should include reference images for R2V', () => {
      const params = {
        ...baseParams,
        references: ['ref1.jpg', 'ref2.jpg', 'ref3.jpg'],
      };
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1,
        params,
        'test',
      );

      expect(result).toHaveProperty('reference_images');
      expect((result as Record<string, unknown>).reference_images).toHaveLength(
        3,
      );
    });

    it('should use single image for I2V', () => {
      const params = { ...baseParams, references: ['ref1.jpg'] };
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1,
        params,
        'test',
      );

      expect(result).toHaveProperty('image', 'ref1.jpg');
      expect(result).not.toHaveProperty('reference_images');
    });

    it('should include last_frame for interpolation', () => {
      const params = {
        ...baseParams,
        endFrame: 'end.jpg',
        references: ['ref1.jpg'],
      };
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1,
        params,
        'test',
      );

      expect(result).toHaveProperty('last_frame', 'end.jpg');
    });
  });

  it.each([
    [MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1, 5, 4],
    [MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_FAST, 5, 4],
    [MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_FAST, 6, 6],
    [MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_FAST, 10, 8],
  ])(
    'uses a provider-supported duration for %s at %i seconds',
    (model, duration, expected) => {
      const result = builder.buildPrompt(
        model,
        { duration, modelCategory: ModelCategory.VIDEO, prompt: 'test' },
        'test',
      );

      expect(result).toHaveProperty('duration', expected);
    },
  );

  describe('buildPrompt - Seedance (#4652)', () => {
    const baseParams: PromptBuilderParams = {
      height: 1080,
      modelCategory: ModelCategory.VIDEO,
      prompt: 'The same presenter walks through the workshop',
      width: 1920,
    };

    it('sends the first reference as the start frame and the rest as identity refs', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
        {
          ...baseParams,
          endFrame: 'end.jpg',
          references: ['start.jpg', 'character-front.jpg', 'product.jpg'],
        },
        'test',
      );

      expect(result).toMatchObject({
        image: 'start.jpg',
        last_frame: 'end.jpg',
        reference_images: ['character-front.jpg', 'product.jpg'],
      });
    });

    it('omits reference_images when only a start frame is supplied', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
        { ...baseParams, references: ['start.jpg'] },
        'test',
      );

      expect(result).toHaveProperty('image', 'start.jpg');
      expect(result).not.toHaveProperty('reference_images');
    });

    it('bounds identity refs by the catalog ceiling per Seedance generation', () => {
      const references = Array.from(
        { length: 12 },
        (_, index) => `ref-${index + 1}.jpg`,
      );

      const seedance20 = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_0,
        { ...baseParams, references },
        'test',
      ) as Record<string, unknown>;
      expect(seedance20.image).toBe('ref-1.jpg');
      expect(seedance20.reference_images).toHaveLength(9);

      const seedance25 = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
        { ...baseParams, references },
        'test',
      ) as Record<string, unknown>;
      expect(seedance25.reference_images).toHaveLength(11);
    });
  });

  describe('buildPrompt - WAN Video', () => {
    it('should require a reference image', () => {
      const params: PromptBuilderParams = {
        modelCategory: ModelCategory.VIDEO,
        prompt: 'test',
      };

      expect(() =>
        builder.buildPrompt(
          MODEL_KEYS.REPLICATE_WAN_VIDEO_WAN_2_2_I2V_FAST,
          params,
          'test',
        ),
      ).toThrow('image is required for WAN Video');
    });

    it('should build with reference image', () => {
      const params: PromptBuilderParams = {
        modelCategory: ModelCategory.VIDEO,
        prompt: 'test',
        references: ['https://example.com/img.jpg'],
      };

      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_WAN_VIDEO_WAN_2_2_I2V_FAST,
        params,
        'test',
      );

      expect(result).toHaveProperty('image', 'https://example.com/img.jpg');
      expect(result).toHaveProperty('go_fast', true);
      expect(result).toHaveProperty('frames_per_second', 16);
    });
  });

  describe('buildPrompt - Wan 3', () => {
    const baseParams: PromptBuilderParams = {
      height: 1080,
      modelCategory: ModelCategory.VIDEO,
      prompt: 'A slow orbit around a ceramic mug',
      width: 1920,
    };
    const firstFrame = 'https://cdn.example.com/first-frame.jpg';

    it('is a supported model', () => {
      expect(builder.getSupportedModels()).toContain(
        MODEL_KEYS.REPLICATE_ALIBABA_WAN_3,
      );
    });

    it('builds text-to-video without an image', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_ALIBABA_WAN_3,
        { ...baseParams, duration: 8, resolution: '720p', seed: 7 },
        'A slow orbit around a ceramic mug',
      );

      expect(result).toEqual({
        aspect_ratio: '16:9',
        duration: 8,
        prompt: 'A slow orbit around a ceramic mug',
        resolution: '720p',
        seed: 7,
      });
    });

    it('maps the first reference onto the first-frame image', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_ALIBABA_WAN_3,
        {
          ...baseParams,
          references: [firstFrame, 'https://cdn.example.com/b'],
        },
        'A slow orbit around a ceramic mug',
      );

      expect(result).toHaveProperty('image', firstFrame);
    });

    it('keeps duration inside the 2 to 30 second range Replicate accepts', () => {
      const build = (duration: number) =>
        builder.buildPrompt(
          MODEL_KEYS.REPLICATE_ALIBABA_WAN_3,
          { ...baseParams, duration },
          'A slow orbit around a ceramic mug',
        );

      expect(build(1)).toHaveProperty('duration', 2);
      expect(build(45)).toHaveProperty('duration', 30);
    });
  });

  describe('buildPrompt - P-Video 2 Pro', () => {
    const baseParams: PromptBuilderParams = {
      height: 1920,
      modelCategory: ModelCategory.VIDEO,
      prompt: 'A reaction shot, then a phone screen',
      width: 1080,
    };
    const build = (overrides: Partial<PromptBuilderParams>) =>
      builder.buildPrompt(
        MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO_2_PRO,
        { ...baseParams, ...overrides },
        'A reaction shot, then a phone screen',
      );

    it('is a supported model', () => {
      expect(builder.getSupportedModels()).toContain(
        MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO_2_PRO,
      );
    });

    it('always sends the mode and resolution the quote is read from', () => {
      expect(build({})).toEqual({
        aspect_ratio: '9:16',
        duration: 5,
        mode: 'speed',
        prompt: 'A reaction shot, then a phone screen',
        prompt_upsampler: 'turbo',
        resolution: '768p',
      });
    });

    it.each([
      ['draft', 'cost'],
      ['low', 'cost'],
      ['high', 'quality'],
      [undefined, 'speed'],
      ['standard', 'speed'],
    ])('maps quality %s to mode %s', (quality, mode) => {
      expect(build({ quality })).toHaveProperty('mode', mode);
    });

    it('keeps 480p and 1080p, and falls back to 768p for a resolution the page does not price', () => {
      expect(build({ resolution: '480P' })).toHaveProperty(
        'resolution',
        '480p',
      );
      expect(build({ resolution: '1080p' })).toHaveProperty(
        'resolution',
        '1080p',
      );
      expect(build({ resolution: '4k' })).toHaveProperty('resolution', '768p');
      expect(build({ resolution: 'high' })).toHaveProperty(
        'resolution',
        '768p',
      );
    });

    it('keeps duration inside 5 to 15 seconds and maps the first reference to the first frame', () => {
      expect(build({ duration: 2 })).toHaveProperty('duration', 5);
      expect(build({ duration: 40 })).toHaveProperty('duration', 15);
      expect(
        build({
          references: [
            'https://cdn.example.com/a',
            'https://cdn.example.com/b',
          ],
          seed: 3,
        }),
      ).toMatchObject({ image: 'https://cdn.example.com/a', seed: 3 });
    });
  });

  describe('buildPrompt - Grok Imagine Video', () => {
    const build = (overrides: Partial<PromptBuilderParams>) =>
      builder.buildPrompt(
        MODEL_KEYS.REPLICATE_XAI_GROK_IMAGINE_VIDEO,
        {
          height: 1920,
          modelCategory: ModelCategory.VIDEO,
          prompt: 'A slow orbit around a ceramic mug',
          width: 1080,
          ...overrides,
        },
        'A slow orbit around a ceramic mug',
      );

    it('always sends the resolution the quote is read from, defaulting to the model default', () => {
      expect(build({})).toEqual({
        aspect_ratio: '9:16',
        duration: 5,
        prompt: 'A slow orbit around a ceramic mug',
        resolution: '720p',
      });
    });

    it.each([
      ['480p', '480p'],
      ['480P', '480p'],
      ['720p', '720p'],
      ['high', '720p'],
      ['low', '480p'],
    ])('maps the requested resolution %s to %s', (resolution, sent) => {
      expect(build({ resolution })).toHaveProperty('resolution', sent);
    });

    it('sends no audio switch, because the provider schema has none', () => {
      expect(build({ isAudioEnabled: false })).not.toHaveProperty(
        'generate_audio',
      );
    });
  });

  describe('buildPrompt - Kling 4.0', () => {
    const baseParams: PromptBuilderParams = {
      height: 1080,
      modelCategory: ModelCategory.VIDEO,
      prompt: 'A product turntable',
      width: 1920,
    };
    const image = (n: number) => `https://cdn.example.com/${n}.jpg`;

    it('is a supported model', () => {
      expect(builder.getSupportedModels()).toContain(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
      );
    });

    it('builds text-to-video with resolution and no image fields', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
        { ...baseParams, duration: 12, resolution: '720p' },
        'A product turntable',
      );

      expect(result).toEqual({
        aspect_ratio: '16:9',
        duration: 12,
        prompt: 'A product turntable',
        resolution: '720p',
      });
    });

    it('sends the first reference as the start frame and the rest as references', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
        {
          ...baseParams,
          endFrame: image(9),
          references: [image(1), image(2), image(3)],
        },
        'A product turntable',
      );

      expect(result).toMatchObject({
        end_image: image(9),
        reference_images: [image(2), image(3)],
        start_image: image(1),
      });
    });

    it('keeps start, end and reference images within the 10 image cap', () => {
      const references = Array.from({ length: 14 }, (_, index) =>
        image(index + 1),
      );
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
        { ...baseParams, endFrame: image(99), references },
        'A product turntable',
      ) as { reference_images?: string[] };

      expect(result.reference_images).toHaveLength(8);
    });

    it('passes one reference video as reference_videos', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
        { ...baseParams, video: 'https://cdn.example.com/previs.mp4' },
        'A product turntable',
      );

      expect(result).toMatchObject({
        reference_videos: ['https://cdn.example.com/previs.mp4'],
      });
    });

    it('keeps duration inside the 3 to 30 second range', () => {
      const build = (duration: number) =>
        builder.buildPrompt(
          MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
          { ...baseParams, duration },
          'A product turntable',
        );

      expect(build(1)).toHaveProperty('duration', 3);
      expect(build(60)).toHaveProperty('duration', 30);
    });
  });

  describe('buildPrompt - Kling 4.0 Flash', () => {
    const baseParams: PromptBuilderParams = {
      height: 1080,
      modelCategory: ModelCategory.VIDEO,
      prompt: 'A product turntable',
      width: 1920,
    };
    const image = (n: number) => `https://cdn.example.com/${n}.jpg`;

    it('is a supported model', () => {
      expect(builder.getSupportedModels()).toContain(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
      );
    });

    it('builds text-to-video without resolution or end frame', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
        {
          ...baseParams,
          duration: 12,
          endFrame: image(9),
          resolution: '1080p',
        },
        'A product turntable',
      );

      expect(result).toEqual({
        aspect_ratio: '16:9',
        duration: 12,
        prompt: 'A product turntable',
      });
    });

    it('sends the first reference as the start frame and the rest as references', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
        { ...baseParams, references: [image(1), image(2), image(3)] },
        'A product turntable',
      );

      expect(result).toMatchObject({
        reference_images: [image(2), image(3)],
        start_image: image(1),
      });
    });

    it('keeps the start image and references within the 10 image cap', () => {
      const references = Array.from({ length: 14 }, (_, index) =>
        image(index + 1),
      );
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
        { ...baseParams, references },
        'A product turntable',
      ) as { reference_images?: string[] };

      expect(result.reference_images).toHaveLength(9);
    });

    it('passes one reference video as reference_videos', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
        { ...baseParams, video: 'https://cdn.example.com/previs.mp4' },
        'A product turntable',
      );

      expect(result).toMatchObject({
        reference_videos: ['https://cdn.example.com/previs.mp4'],
      });
    });

    it('keeps duration inside the 3 to 20 second range', () => {
      const build = (duration: number) =>
        builder.buildPrompt(
          MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
          { ...baseParams, duration },
          'A product turntable',
        );

      expect(build(1)).toHaveProperty('duration', 3);
      expect(build(60)).toHaveProperty('duration', 20);
    });
  });

  describe('buildPrompt - Alibaba HappyWan', () => {
    const baseParams: PromptBuilderParams = {
      height: 1080,
      modelCategory: ModelCategory.VIDEO,
      prompt: 'A neon-lit rainstorm over Tokyo',
      width: 1920,
    };
    const image = (n: number) => `https://cdn.example.com/${n}.png`;

    it('is a supported model', () => {
      expect(builder.getSupportedModels()).toContain(
        MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
      );
    });

    it('builds text-to-video with default 1080p resolution and clamps duration to 2-45s', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
        {
          ...baseParams,
          duration: 45,
          isAudioEnabled: true,
        },
        'A neon-lit rainstorm over Tokyo',
      );

      expect(result).toEqual({
        aspect_ratio: '16:9',
        duration: 45,
        generate_audio: true,
        prompt: 'A neon-lit rainstorm over Tokyo',
        resolution: '1080p',
      });
      expect(
        builder.buildPrompt(
          MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
          { ...baseParams, duration: 1, resolution: '480p' },
          'Short clip',
        ),
      ).toMatchObject({ duration: 2, resolution: '480p' });
      expect(
        builder.buildPrompt(
          MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
          { ...baseParams, duration: 90, resolution: '720p' },
          'Long clip',
        ),
      ).toMatchObject({ duration: 45, resolution: '720p' });
    });

    it('sends first and last frame images without reference_images', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
        {
          ...baseParams,
          endFrame: image(2),
          references: [image(1)],
        },
        'Smooth morph between keyframes',
      );

      expect(result).toMatchObject({
        first_frame_image: image(1),
        last_frame_image: image(2),
      });
      expect(result).not.toHaveProperty('reference_images');
    });

    it('routes multiple images to reference_images with task_type reference up to 50', () => {
      const references = Array.from({ length: 55 }, (_, i) => image(i + 1));
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
        { ...baseParams, references },
        'Character sheet scenes',
      ) as {
        first_frame_image?: string;
        reference_images?: string[];
        task_type?: string;
      };

      expect(result.task_type).toBe('reference');
      expect(result.reference_images).toHaveLength(50);
      expect(result.first_frame_image).toBeUndefined();
    });
  });

  describe('buildPrompt - Kling V2.1', () => {
    it('should require reference image', () => {
      const params: PromptBuilderParams = {
        modelCategory: ModelCategory.VIDEO,
        prompt: 'test',
      };

      expect(() =>
        builder.buildPrompt(
          MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_1,
          params,
          'test',
        ),
      ).toThrow('start_image is required for Kling V2.1');
    });

    it('should build with reference and default duration', () => {
      const params: PromptBuilderParams = {
        modelCategory: ModelCategory.VIDEO,
        prompt: 'test',
        references: ['ref.jpg'],
      };

      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_1,
        params,
        'test',
      );

      expect(result).toHaveProperty('start_image', 'ref.jpg');
      expect(result).toHaveProperty('duration', 5);
      expect(result).toHaveProperty('mode', 'standard');
    });

    it('should use pro mode when endFrame provided', () => {
      const params: PromptBuilderParams = {
        endFrame: 'end.jpg',
        modelCategory: ModelCategory.VIDEO,
        prompt: 'test',
        references: ['ref.jpg'],
      };

      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_1,
        params,
        'test',
      );

      expect(result).toHaveProperty('mode', 'pro');
      expect(result).toHaveProperty('end_image', 'end.jpg');
    });
  });

  describe('buildPrompt - Kling Avatar V2', () => {
    it('should require portrait image', () => {
      const params: PromptBuilderParams = {
        audioUrl: 'audio.mp3',
        modelCategory: ModelCategory.VIDEO,
        prompt: 'test',
      };

      expect(() =>
        builder.buildPrompt(
          MODEL_KEYS.REPLICATE_KWAIVGI_KLING_AVATAR_V2,
          params,
          'test',
        ),
      ).toThrow('Portrait image is required for Kling Avatar V2');
    });

    it('should require audio URL', () => {
      const params: PromptBuilderParams = {
        modelCategory: ModelCategory.VIDEO,
        prompt: 'test',
        references: ['portrait.jpg'],
      };

      expect(() =>
        builder.buildPrompt(
          MODEL_KEYS.REPLICATE_KWAIVGI_KLING_AVATAR_V2,
          params,
          'test',
        ),
      ).toThrow('Audio file is required for Kling Avatar V2');
    });

    it('should build with image and audio', () => {
      const params: PromptBuilderParams = {
        audioUrl: 'audio.mp3',
        modelCategory: ModelCategory.VIDEO,
        prompt: '',
        references: ['portrait.jpg'],
      };

      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_AVATAR_V2,
        params,
        'Say hello',
      );

      expect(result).toHaveProperty('image', 'portrait.jpg');
      expect(result).toHaveProperty('audio', 'audio.mp3');
      expect(result).toHaveProperty('prompt', 'Say hello');
    });
  });

  describe('buildPrompt - Kling V3', () => {
    it('should use pro mode in production', () => {
      const params: PromptBuilderParams = {
        modelCategory: ModelCategory.VIDEO,
        prompt: 'test',
      };

      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_VIDEO,
        params,
        'test',
      );

      expect(result).toHaveProperty('mode', 'pro');
    });

    it('should use standard mode in development', () => {
      const devBuilder = new ReplicateVideoBuilder(createConfigService(true));
      const params: PromptBuilderParams = {
        modelCategory: ModelCategory.VIDEO,
        prompt: 'test',
      };

      const result = devBuilder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_VIDEO,
        params,
        'test',
      );

      expect(result).toHaveProperty('mode', 'standard');
    });

    it('should clamp duration between 3 and 15', () => {
      const params: PromptBuilderParams = {
        duration: 30,
        modelCategory: ModelCategory.VIDEO,
        prompt: 'test',
      };

      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_VIDEO,
        params,
        'test',
      );

      expect(result).toHaveProperty('duration', 15);
    });
  });

  describe('buildPrompt - remaining Kling variants', () => {
    const baseParams: PromptBuilderParams = {
      height: 1080,
      modelCategory: ModelCategory.VIDEO,
      prompt: 'test',
      width: 1920,
    };

    it('preserves Kling master defaults and optional inputs', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_1_MASTER,
        {
          ...baseParams,
          blacklist: ['blur'],
          duration: 10,
          references: ['start.jpg'],
        },
        'A tracking shot',
      );

      expect(result).toMatchObject({
        aspect_ratio: '16:9',
        duration: 10,
        negative_prompt: 'blur',
        prompt: 'A tracking shot',
        start_image: 'start.jpg',
      });
    });

    it('preserves Kling V1.6 end-frame and reference-image mapping', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V1_6_PRO,
        {
          ...baseParams,
          endFrame: 'end.jpg',
          references: ['start.jpg', 'ref-1.jpg', 'ref-2.jpg'],
        },
        'A slow orbit',
      );

      expect(result).toMatchObject({
        duration: 5,
        end_image: 'end.jpg',
        prompt: 'A slow orbit',
        reference_images: ['ref-1.jpg', 'ref-2.jpg'],
        start_image: 'start.jpg',
      });
    });

    it('preserves Kling V3 Omni reference and video limits', () => {
      const references = Array.from(
        { length: 8 },
        (_, index) => `ref-${index + 1}.jpg`,
      );
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_OMNI_VIDEO,
        {
          ...baseParams,
          blacklist: ['artifact'],
          duration: 30,
          endFrame: 'end.jpg',
          isAudioEnabled: false,
          references,
          video: 'reference.mp4',
        },
        'A cinematic reveal',
      );

      expect(result).toMatchObject({
        duration: 15,
        end_image: 'end.jpg',
        generate_audio: false,
        mode: 'pro',
        negative_prompt: 'artifact',
        prompt: 'A cinematic reveal',
        reference_images: references.slice(0, 7),
        reference_video: 'reference.mp4',
        video_reference_type: 'feature',
      });
      expect(result).not.toHaveProperty('start_image');
    });

    it('preserves Kling V2.6 duration fallback and seed', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6,
        {
          ...baseParams,
          blacklist: ['noise'],
          duration: 7,
          isAudioEnabled: true,
          references: ['start.jpg'],
          seed: 42,
        },
        'A locked-off shot',
      );

      expect(result).toMatchObject({
        duration: 5,
        generate_audio: true,
        negative_prompt: 'noise',
        prompt: 'A locked-off shot',
        seed: 42,
        start_image: 'start.jpg',
      });
    });

    it('preserves Kling O1 duration and reference limits', () => {
      const result = builder.buildPrompt(
        MODEL_KEYS.REPLICATE_KWAIVGI_KLING_O1,
        {
          ...baseParams,
          duration: 1,
          references: [
            'one.jpg',
            'two.jpg',
            'three.jpg',
            'four.jpg',
            'five.jpg',
          ],
          seed: 7,
        },
        'A product spin',
      );

      expect(result).toEqual({
        duration: 3,
        prompt: 'A product spin',
        reference_images: ['one.jpg', 'two.jpg', 'three.jpg', 'four.jpg'],
        seed: 7,
      });
    });
  });

  describe('buildPrompt - model approved from the provider list', () => {
    it('maps standard inputs onto the reviewed schema instead of throwing', () => {
      const input = builder.buildPrompt(
        'acme/new-video-model',
        {
          aspectRatio: '9:16',
          duration: 50,
          endFrame: 'https://cdn.example.com/end.png',
          isAudioEnabled: false,
          modelCategory: ModelCategory.VIDEO,
          modelInputSchema: happyWanInputSchema,
          prompt: '',
          references: ['https://cdn.example.com/start.png'],
          resolution: '720P',
          video: 'https://cdn.example.com/clip.mp4',
        },
        'a fox in the snow',
      );
      expect(input).toEqual({
        aspect_ratio: '9:16',
        duration: 45,
        first_frame_image: 'https://cdn.example.com/start.png',
        generate_audio: false,
        last_frame_image: 'https://cdn.example.com/end.png',
        prompt: 'a fox in the snow',
        resolution: '720p',
      });
    });

    it('sends several images to the reference array, never with frames', () => {
      const input = builder.buildPrompt(
        'acme/new-video-model',
        {
          modelCategory: ModelCategory.VIDEO,
          modelInputSchema: happyWanInputSchema,
          prompt: '',
          references: ['https://a.example/1.png', 'https://a.example/2.png'],
        },
        'two shots',
      );
      expect(input).toMatchObject({
        duration: 5,
        reference_images: [
          'https://a.example/1.png',
          'https://a.example/2.png',
        ],
      });
      expect(input).not.toHaveProperty('first_frame_image');
      expect(input).not.toHaveProperty('reference_videos');
    });

    it('sends only prompt, duration and ratio without a reviewed schema', () => {
      expect(
        builder.buildPrompt(
          'acme/new-video-model',
          {
            aspectRatio: '16:9',
            duration: 6,
            modelCategory: ModelCategory.VIDEO,
            prompt: '',
          },
          'city at night',
        ),
      ).toEqual({ aspect_ratio: '16:9', duration: 6, prompt: 'city at night' });
    });
  });
});
