import type { CreateVideoDto } from '@api/collections/videos/dto/create-video.dto';
import type { ResolvedVideoGenerationRequest } from '@api/collections/videos/services/video-generation.types';
import {
  type CompiledDispatchReferenceDeps,
  collectGenerationSourceIds,
  prepareGenerationBrief,
} from '@api/collections/videos/services/video-generation-brief.util';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces';
import { describe, expect, it, vi } from 'vitest';

describe('collectGenerationSourceIds', () => {
  it('lists every reference once, in reference, end frame, video, audio order', () => {
    const dto = {
      audioReferences: ['audio-1'],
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
    options: { height?: number; videoIds?: string[]; width?: number } = {},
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
        createVideoDto: { videoReferences: options.videoIds ?? ['video-1'] },
        grantedAvatarOwners: new Map(),
        model,
        referenceIds: [],
        user: { organizationId: 'org-1' },
      } as unknown as ResolvedVideoGenerationRequest,
      width: 720,
    });
    return { copyInS3, getPresignedDownloadUrlForObjectKey, result };
  }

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

  it('sends a block-out and a turnaround to Kling 4.0 together', async () => {
    const { result } = await prepare(
      MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
      30,
      {
        videoIds: ['video-1', 'video-2'],
      },
    );

    expect(result.compiledDispatch?.reference_videos).toHaveLength(2);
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
});
