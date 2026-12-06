import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import {
  REFERENCE_SCENE_READ_CREDITS,
  ReferenceSceneReadService,
  toReferenceScenes,
} from '@api/services/agent-orchestrator/tools/reference-scene-read.service';
import { describe, expect, it, vi } from 'vitest';

const scope = { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' };

const analyzerScenes = {
  scenes: [
    {
      endSeconds: 4,
      keyframeSeconds: 2,
      semanticIntent: 'Hook',
      startSeconds: 0,
      transcriptSlice: 'Stop scrolling',
      visualIntent: 'A hand opens a box',
    },
    {
      endSeconds: 12.5,
      keyframeSeconds: 8,
      semanticIntent: 'Product close-up',
      startSeconds: 4,
      transcriptSlice: 'It takes ten seconds',
      visualIntent: 'The product on a table',
    },
  ],
};

function build(
  options: {
    cached?: unknown;
    credits?: Record<string, unknown>;
    duration?: number;
    post?: unknown;
    size?: number;
    video?: unknown;
  } = {},
) {
  const video =
    'video' in options
      ? options.video
      : { cdnUrl: 'https://cdn.test/ref.mp4', id: 'video-1', s3Key: null };
  const prisma = {
    ingredient: { findFirst: vi.fn().mockResolvedValue(video) },
    post: {
      findFirst: vi.fn().mockResolvedValue(
        'post' in options
          ? options.post
          : {
              entityIngredientId: null,
              ingredientLinks: [{ ingredient: { id: 'video-1' } }],
            },
      ),
    },
    referenceSceneRead: {
      findUnique: vi.fn().mockResolvedValue(options.cached ?? null),
      upsert: vi.fn().mockResolvedValue({}),
    },
  };
  const files = {
    generateThumbnail: vi.fn().mockResolvedValue({
      ingredientId: 'thumb',
      thumbnailUrl: 'https://cdn.test/thumb.jpg',
    }),
    probeMediaFromUrl: vi.fn().mockResolvedValue({
      durationSeconds: options.duration ?? 12.5,
      sizeBytes: options.size ?? 1_000_000,
    }),
  };
  const whisper = {
    transcribeUrl: vi.fn().mockResolvedValue({ text: 'Stop scrolling' }),
  };
  const openrouter = {
    chatCompletion: vi.fn().mockResolvedValue({
      choices: [{ message: { content: JSON.stringify(analyzerScenes) } }],
    }),
  };
  const credits = {
    deductCreditsFromOrganization: vi.fn(),
    releaseReservation: vi.fn().mockResolvedValue(undefined),
    reserveCredits: vi.fn().mockResolvedValue({ amount: 2, id: 'res-1' }),
    settleReservation: vi.fn().mockResolvedValue(undefined),
    ...options.credits,
  };
  const service = new ReferenceSceneReadService(
    prisma as never,
    { buildUrl: vi.fn((key: string) => `https://cdn.test/${key}`) } as never,
    files as never,
    whisper as never,
    openrouter as never,
    credits as never,
  );
  return { credits, files, openrouter, prisma, service, whisper };
}

describe('ReferenceSceneReadService.read', () => {
  it('reads the video, stores its scenes and charges 2 workspace credits', async () => {
    const { credits, prisma, service } = build();

    const result = await service.read(scope, 'post-1');

    expect(result).toEqual({
      cached: false,
      creditsCharged: REFERENCE_SCENE_READ_CREDITS,
      durationSeconds: 12.5,
      scenes: [
        {
          description: 'A hand opens a box',
          durationSeconds: 4,
          endSeconds: 4,
          startSeconds: 0,
          title: 'Hook',
        },
        {
          description: 'The product on a table',
          durationSeconds: 8.5,
          endSeconds: 12.5,
          startSeconds: 4,
          title: 'Product close-up',
        },
      ],
      status: 'read',
    });
    expect(credits.reserveCredits).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 2, organizationId: 'org-1' }),
    );
    expect(credits.settleReservation).toHaveBeenCalledWith(
      expect.objectContaining({ actualAmount: 2, reservationId: 'res-1' }),
    );
    expect(prisma.referenceSceneRead.upsert).toHaveBeenCalledTimes(1);
  });

  it('serves a stored read without reading or charging again', async () => {
    const stored = [
      {
        description: 'A hand opens a box',
        durationSeconds: 4,
        endSeconds: 4,
        startSeconds: 0,
        title: 'Hook',
      },
    ];
    const { credits, files, service, whisper } = build({
      cached: { durationSeconds: 4, scenes: stored },
    });

    const result = await service.read(scope, 'post-1');

    expect(result).toEqual({
      cached: true,
      creditsCharged: 0,
      durationSeconds: 4,
      scenes: stored,
      status: 'read',
    });
    expect(credits.reserveCredits).not.toHaveBeenCalled();
    expect(whisper.transcribeUrl).not.toHaveBeenCalled();
    expect(files.probeMediaFromUrl).not.toHaveBeenCalled();
  });

  it('reports a post without a video and charges nothing', async () => {
    const { credits, service } = build({ video: null });

    expect(await service.read(scope, 'post-1')).toEqual({
      reason: 'no_video',
      status: 'unavailable',
    });
    expect(credits.reserveCredits).not.toHaveBeenCalled();
  });

  it('reports a post of another organization as having no video', async () => {
    const { prisma, service } = build({ post: null });

    expect(await service.read(scope, 'post-other')).toEqual({
      reason: 'no_video',
      status: 'unavailable',
    });
    expect(prisma.ingredient.findFirst).not.toHaveBeenCalled();
  });

  it('refuses a video over 60 seconds before holding any credits', async () => {
    const { credits, service } = build({ duration: 75 });

    expect(await service.read(scope, 'post-1')).toEqual({
      reason: 'too_long',
      status: 'unavailable',
    });
    expect(credits.reserveCredits).not.toHaveBeenCalled();
  });

  it('refuses a video over 100 MiB before holding any credits', async () => {
    const { credits, service } = build({ size: 104_857_601 });

    expect(await service.read(scope, 'post-1')).toEqual({
      reason: 'too_large',
      status: 'unavailable',
    });
    expect(credits.reserveCredits).not.toHaveBeenCalled();
  });

  it('runs nothing when the workspace cannot pay for the read', async () => {
    const { prisma, service, whisper } = build({
      credits: {
        reserveCredits: vi
          .fn()
          .mockRejectedValue(
            new BusinessLogicException(
              'Insufficient credits',
              {},
              'INSUFFICIENT_CREDITS',
            ),
          ),
      },
    });

    expect(await service.read(scope, 'post-1')).toEqual({
      reason: 'insufficient_credits',
      status: 'unavailable',
    });
    expect(whisper.transcribeUrl).not.toHaveBeenCalled();
    expect(prisma.referenceSceneRead.upsert).not.toHaveBeenCalled();
  });

  it('releases the hold and stores nothing when the analysis fails', async () => {
    const { credits, openrouter, prisma, service } = build();
    openrouter.chatCompletion.mockRejectedValue(new Error('provider down'));

    expect(await service.read(scope, 'post-1')).toEqual({
      reason: 'read_failed',
      status: 'unavailable',
    });
    expect(credits.releaseReservation).toHaveBeenCalledWith({
      organizationId: 'org-1',
      reservationId: 'res-1',
    });
    expect(credits.settleReservation).not.toHaveBeenCalled();
    expect(prisma.referenceSceneRead.upsert).not.toHaveBeenCalled();
  });

  it('releases the hold when the analyzer returns scenes outside the video', async () => {
    const { credits, openrouter, service } = build();
    openrouter.chatCompletion.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              scenes: [{ ...analyzerScenes.scenes[0], endSeconds: 40 }],
            }),
          },
        },
      ],
    });

    expect((await service.read(scope, 'post-1')).status).toBe('unavailable');
    expect(credits.releaseReservation).toHaveBeenCalledTimes(1);
  });
});

describe('toReferenceScenes', () => {
  const base = {
    keyframeSeconds: 1,
    semanticIntent: 'Hook',
    startSeconds: 0,
    transcriptSlice: '',
    visualIntent: 'A box',
  };

  it('rejects overlapping scenes', () => {
    expect(
      toReferenceScenes(
        [
          { ...base, endSeconds: 5 },
          { ...base, endSeconds: 8, keyframeSeconds: 6, startSeconds: 3 },
        ],
        10,
      ),
    ).toBeUndefined();
  });

  it('rejects an empty scene', () => {
    expect(
      toReferenceScenes([{ ...base, endSeconds: 0.04, startSeconds: 0 }], 10),
    ).toBeUndefined();
  });

  it('rejects a keyframe outside its scene', () => {
    expect(
      toReferenceScenes([{ ...base, endSeconds: 5, keyframeSeconds: 9 }], 10),
    ).toBeUndefined();
  });

  it('keeps contiguous scenes with their own durations', () => {
    expect(
      toReferenceScenes(
        [
          { ...base, endSeconds: 3 },
          { ...base, endSeconds: 10, keyframeSeconds: 5, startSeconds: 3 },
        ],
        10,
      )?.map((scene) => scene.durationSeconds),
    ).toEqual([3, 7]);
  });
});
