import type { CreateVideoDto } from '@api/collections/videos/dto/create-video.dto';
import type { ResolvedVideoGenerationRequest } from '@api/collections/videos/services/video-generation.types';
import {
  type CompiledDispatchReferenceDeps,
  collectGenerationSourceIds,
  prepareGenerationBrief,
} from '@api/collections/videos/services/video-generation-brief.util';
import { REMAINING_VIDEO_GENERATION_BRIEF_FAMILIES } from '@api/services/generation-brief/remaining-video-generation-brief-families';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces';
import { describe, expect, it, vi } from 'vitest';

describe('collectGenerationSourceIds', () => {
  it('lists every reference once, in reference, end frame, video, audio order', () => {
    const dto = {
      audioReferences: ['audio-1'],
      sourceVideoId: 'video-1',
      endFrame: 'img-2',
      videoReferences: ['video-1', 'img-1'],
    } as CreateVideoDto;

    expect(collectGenerationSourceIds(dto, ['img-1', 'img-2'])).toEqual([
      'img-1',
      'img-2',
      'video-1',
      'audio-1',
    ]);
  });

  it('returns only the image references when nothing else is attached', () => {
    expect(collectGenerationSourceIds({} as CreateVideoDto, ['img-1'])).toEqual(
      ['img-1'],
    );
  });
});

describe('prepareGenerationBrief reference videos', () => {
  async function prepare(
    model: string,
    duration = 5,
    options: {
      height?: number;
      videoIds?: string[];
      width?: number;
      isSourceEdit?: boolean;
    } = {},
  ) {
    const copyInS3 = vi.fn().mockResolvedValue(undefined);
    const getPresignedDownloadUrlForObjectKey = vi
      .fn()
      .mockImplementation(
        async (key: string) => `https://storage.test/${key}?Signature=x`,
      );
    const getPresignedDownloadUrl = vi
      .fn()
      .mockResolvedValue('https://storage.test/plain?Signature=x');
    const deps = {
      configService: { isAuthorizedMediaDeliveryEnabled: true },
      filesClientService: {
        copyInS3,
        getPresignedDownloadUrl,
        getPresignedDownloadUrlForObjectKey,
      },
      ingredientsService: {
        findOne: vi.fn().mockResolvedValue({
          id: 'video-1',
          metadata: {
            duration,
            height: options.height ?? 1280,
            width: options.width ?? 720,
          },
          s3Key: 'ingredients/videos/video-1',
        }),
      },
      referenceUrls: { resolveUrl: vi.fn() },
    } as unknown as CompiledDispatchReferenceDeps;
    const result = await prepareGenerationBrief(deps, {
      generationHarness: {
        enhancedPrompt: 'The player returns a lob',
        status: 'skipped',
      } as unknown as GenerationHarnessReceipt,
      height: 1280,
      resolved: {
        audioReferenceUrls: new Map(),
        createVideoDto: {
          ...(options.isSourceEdit ? { sourceVideoId: 'video-1' } : {}),
          videoReferences:
            options.videoIds ?? (options.isSourceEdit ? [] : ['video-1']),
        },
        sourceVideo: options.isSourceEdit
          ? {
              assetId: 'video-1',
              durationSeconds: duration,
              width: options.width ?? 720,
              height: options.height ?? 1280,
            }
          : undefined,
        grantedAvatarOwners: new Map(),
        model,
        referenceIds: [],
        user: { organizationId: 'org-1' },
      } as unknown as ResolvedVideoGenerationRequest,
      width: 720,
    });
    return { copyInS3, getPresignedDownloadUrlForObjectKey, result };
  }

  it('resolves the owned source into base_video and bills its exact duration', async () => {
    const { result } = await prepare(
      MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
      5.25,
      { isSourceEdit: true },
    );
    expect(result.compiledDispatch?.base_video).toBe(
      'https://storage.test/provider-inputs/videos/video-1.mp4?Signature=x',
    );
    expect(result.compiledDispatch).not.toHaveProperty('reference_videos');
    expect(result.compiledDispatch).not.toHaveProperty('duration');
    expect(result.referenceVideoSeconds).toBe(5.25);
    expect(result.evidence.actionVerb).toBe('edit');
  });

  it.each([
    MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
  ])('gives %s an .mp4-named copy of the reference video', async (modelKey) => {
    const { copyInS3, result } = await prepare(modelKey);

    expect(copyInS3).toHaveBeenCalledWith(
      'ingredients/videos/video-1',
      'provider-inputs/videos/video-1.mp4',
    );
    expect(result.compiledDispatch?.reference_videos).toEqual([
      'https://storage.test/provider-inputs/videos/video-1.mp4?Signature=x',
    ]);
  });

  it.each([
    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH, 20, 21, 20],
    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4, 30, 31, 30],
  ])(
    'allows %s reference videos up to the provider limit',
    async (modelKey, allowed, tooLong, limit) => {
      const { result } = await prepare(modelKey, allowed);
      expect(result.compiledDispatch?.reference_videos).toHaveLength(1);

      await expect(prepare(modelKey, tooLong)).rejects.toMatchObject({
        response: {
          detail: expect.stringContaining(`between 3 and ${limit} seconds`),
        },
      });
    },
  );

  it.each([
    MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
  ])(
    'rejects a reference video under 700 px on %s before anything is held',
    async (modelKey) => {
      await expect(
        prepare(modelKey, 5, { height: 960, width: 540 }),
      ).rejects.toMatchObject({
        response: {
          detail: expect.stringMatching(/at least 700 px.*width 540/),
        },
      });
    },
  );

  it('sends two reference videos to Kling 4.0 Flash within its 20 second total', async () => {
    const { result } = await prepare(
      MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
      10,
      { videoIds: ['video-1', 'video-2'] },
    );

    expect(result.compiledDispatch?.reference_videos).toHaveLength(2);
  });

  it('rejects Kling 4.0 Flash reference videos that add up to more than 20 seconds', async () => {
    await expect(
      prepare(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH, 12, {
        videoIds: ['video-1', 'video-2'],
      }),
    ).rejects.toMatchObject({
      response: { detail: expect.stringContaining('add up to 20 seconds') },
    });
  });

  it('counts the source in the combined seconds and reports them', async () => {
    await expect(
      prepare(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH, 12, {
        isSourceEdit: true,
        videoIds: ['video-2'],
      }),
    ).rejects.toMatchObject({
      response: {
        detail: expect.stringContaining('these add up to 24.0 s'),
      },
    });
  });

  it('sends up to five reference videos to Kling 4.0 Flash within its 20 second total', async () => {
    const { result } = await prepare(
      MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
      4,
      { videoIds: ['v1', 'v2', 'v3', 'v4', 'v5'] },
    );

    expect(result.compiledDispatch?.reference_videos).toHaveLength(5);
  });

  it('rejects Kling 4.0 reference videos that add up to more than 30 seconds', async () => {
    await expect(
      prepare(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4, 8, {
        videoIds: ['v1', 'v2', 'v3', 'v4'],
      }),
    ).rejects.toMatchObject({
      response: { detail: expect.stringContaining('add up to 30 seconds') },
    });
  });

  it('sends a block-out and a turnaround to Kling 4.0 together', async () => {
    const { result } = await prepare(
      MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
      15,
      {
        videoIds: ['video-1', 'video-2'],
      },
    );

    expect(result.compiledDispatch?.reference_videos).toHaveLength(2);
  });

  it('sends Seedance 2.0 Mini a clip within its own 2 to 15 seconds', async () => {
    const model = MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_0_MINI;
    const { result } = await prepare(model, 12);

    expect(result.compiledDispatch?.video_urls).toHaveLength(1);
    await expect(prepare(model, 2.5)).resolves.toBeDefined();
    for (const seconds of [1.5, 16])
      await expect(prepare(model, seconds)).rejects.toMatchObject({
        response: {
          detail: expect.stringContaining('between 2 and 15 seconds'),
        },
      });
  });

  it('leaves other models on the stored key', async () => {
    const { copyInS3, result } = await prepare(
      MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
    );

    expect(copyInS3).not.toHaveBeenCalled();
    expect(result.compiledDispatch?.reference_videos).toEqual([
      'https://storage.test/ingredients/videos/video-1?Signature=x',
    ]);
  });

  async function prepareWithStartFrame(
    model: string,
    size: { height: number; width: number },
  ) {
    const findOne = vi
      .fn()
      .mockResolvedValue({ id: 'image-1', metadata: size });
    const deps = {
      configService: { isAuthorizedMediaDeliveryEnabled: true },
      filesClientService: {},
      ingredientsService: { findOne },
      referenceUrls: {
        resolveUrl: vi.fn().mockResolvedValue('https://storage.test/image-1'),
      },
    } as unknown as CompiledDispatchReferenceDeps;
    const result = await prepareGenerationBrief(deps, {
      generationHarness: {
        enhancedPrompt: 'The player returns a lob',
        status: 'skipped',
      } as unknown as GenerationHarnessReceipt,
      height: 1280,
      resolved: {
        audioReferenceUrls: new Map(),
        createVideoDto: {},
        grantedAvatarOwners: new Map(),
        model,
        referenceIds: ['image-1'],
        user: { organizationId: 'org-1' },
      } as unknown as ResolvedVideoGenerationRequest,
      width: 720,
    });
    return { findOne, result };
  }

  it.each([
    MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
  ])(
    'rejects a start frame under 300 px on %s before anything is held',
    async (modelKey) => {
      await expect(
        prepareWithStartFrame(modelKey, { height: 512, width: 288 }),
      ).rejects.toMatchObject({
        response: {
          detail: expect.stringMatching(/start frame must be at least 300 px/),
        },
      });
    },
  );

  it('rejects a start frame wider than 5:2 on Kling 4.0', async () => {
    await expect(
      prepareWithStartFrame(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4, {
        height: 400,
        width: 1200,
      }),
    ).rejects.toMatchObject({
      response: { detail: expect.stringContaining('between 2:5 and 5:2') },
    });
  });

  it('sends a 9:16 start frame to Kling 4.0 Flash', async () => {
    const { findOne, result } = await prepareWithStartFrame(
      MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
      { height: 1280, width: 720 },
    );

    expect(findOne).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'image-1', organizationId: 'org-1' }),
      [{ path: 'metadata', select: ['width', 'height'] }],
    );
    expect(result.compiledDispatch?.start_image).toBe(
      'https://storage.test/image-1',
    );
  });

  it('does not check frame size for a model with no published limits', async () => {
    const { findOne } = await prepareWithStartFrame(
      MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      { height: 100, width: 100 },
    );

    expect(findOne).not.toHaveBeenCalled();
  });
});

describe('prepareGenerationBrief end frames', () => {
  const endFrameModels = REMAINING_VIDEO_GENERATION_BRIEF_FAMILIES.flatMap(
    ({ profiles, spec }) =>
      spec.firstFrameField && spec.lastFrameField
        ? profiles
            .filter(({ references }) =>
              references.nativeFields.includes(spec.lastFrameField as string),
            )
            .map(
              ({ modelKey }) =>
                [
                  modelKey,
                  spec.firstFrameField as string,
                  spec.lastFrameField as string,
                ] as const,
            )
        : [],
  );

  function prepareWithFrames(model: string, ownedIds: string[]) {
    const deps = {
      configService: { isAuthorizedMediaDeliveryEnabled: true },
      filesClientService: {},
      ingredientsService: {
        findOne: vi
          .fn()
          .mockResolvedValue({ metadata: { height: 1280, width: 720 } }),
      },
      referenceUrls: {
        resolveUrl: vi.fn(
          async ({
            organizationId,
            referenceId,
          }: {
            organizationId: string;
            referenceId: string;
          }) =>
            organizationId === 'org-1' && ownedIds.includes(referenceId)
              ? `https://storage.test/${referenceId}`
              : null,
        ),
      },
    } as unknown as CompiledDispatchReferenceDeps;
    return prepareGenerationBrief(deps, {
      generationHarness: {
        enhancedPrompt: 'The player returns a lob',
        status: 'skipped',
      } as unknown as GenerationHarnessReceipt,
      height: 1280,
      resolved: {
        audioReferenceUrls: new Map(),
        createVideoDto: { endFrame: 'image-2' },
        grantedAvatarOwners: new Map(),
        model,
        referenceIds: ['image-1'],
        user: { organizationId: 'org-1' },
      } as unknown as ResolvedVideoGenerationRequest,
      width: 720,
    });
  }

  it.each(endFrameModels)(
    'sends %s both frames as links, in %s and %s',
    async (model, firstFrameField, lastFrameField) => {
      const { compiledDispatch } = await prepareWithFrames(model, [
        'image-1',
        'image-2',
      ]);

      expect(compiledDispatch).toMatchObject({
        [firstFrameField]: 'https://storage.test/image-1',
        [lastFrameField]: 'https://storage.test/image-2',
      });
    },
  );

  it.each([MODEL_KEYS.FAL_KLING_V4_5_PREVIEW, MODEL_KEYS.FAL_MINIMAX_H3_MAX])(
    'refuses an end frame %s cannot resolve',
    async (model) => {
      await expect(prepareWithFrames(model, ['image-1'])).rejects.toMatchObject(
        {
          response: {
            detail:
              'Could not resolve a source URL for the end_image_url reference',
          },
        },
      );
    },
  );
});
