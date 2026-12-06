import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import {
  REFERENCE_SCENE_READ_CREDITS,
  ReferenceSceneReadService,
  toReferenceScenes,
} from '@api/services/agent-orchestrator/tools/reference-scene-read.service';
import { describe, expect, it } from 'vitest';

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

interface BuildOptions {
  cached?: unknown;
  duration?: number;
  holdFails?: Error;
  post?: unknown;
  provider?: () => Promise<unknown>;
  size?: number;
  video?: unknown;
}

/** In-memory stand-ins that keep state, so a test asserts what was left behind. */
function build(options: BuildOptions = {}) {
  const video =
    'video' in options
      ? options.video
      : { cdnUrl: 'https://cdn.test/ref.mp4', id: 'video-1', s3Key: null };
  const stored: unknown[] = [];
  const ledger = {
    held: [] as number[],
    released: [] as string[],
    settled: [] as number[],
  };
  const paidCalls: string[] = [];
  const prisma = {
    ingredient: { findFirst: async () => video },
    post: {
      findFirst: async () =>
        'post' in options
          ? options.post
          : {
              entityIngredientId: null,
              ingredientLinks: [{ ingredient: { id: 'video-1' } }],
            },
    },
    referenceSceneRead: {
      findUnique: async () => options.cached ?? null,
      upsert: async (args: { create: unknown }) => {
        stored.push(args.create);
        return args.create;
      },
    },
  };
  const files = {
    generateThumbnail: async () => ({
      ingredientId: 'thumb',
      thumbnailUrl: 'https://cdn.test/thumb.jpg',
    }),
    probeMediaFromUrl: async () => {
      paidCalls.push('probe');
      return {
        durationSeconds: options.duration ?? 12.5,
        sizeBytes: options.size ?? 1_000_000,
      };
    },
  };
  const whisper = {
    transcribeUrl: async () => {
      paidCalls.push('transcribe');
      return { text: 'Stop scrolling' };
    },
  };
  const openrouter = {
    chatCompletion:
      options.provider ??
      (async () => ({
        choices: [{ message: { content: JSON.stringify(analyzerScenes) } }],
      })),
  };
  const credits = {
    deductCreditsFromOrganization: async () => undefined,
    releaseReservation: async (args: { reservationId: string }) => {
      ledger.released.push(args.reservationId);
    },
    reserveCredits: async (args: { amount: number }) => {
      if (options.holdFails) throw options.holdFails;
      ledger.held.push(args.amount);
      return { amount: args.amount, id: 'res-1' };
    },
    settleReservation: async (args: { actualAmount: number }) => {
      ledger.settled.push(args.actualAmount);
    },
  };
  const service = new ReferenceSceneReadService(
    prisma as never,
    { buildUrl: (key: string) => `https://cdn.test/${key}` } as never,
    files as never,
    whisper as never,
    openrouter as never,
    credits as never,
  );
  return { ledger, paidCalls, service, stored };
}

const HOOK_SCENE = {
  description: 'A hand opens a box',
  durationSeconds: 4,
  endSeconds: 4,
  startSeconds: 0,
  title: 'Hook',
};

describe('ReferenceSceneReadService.read', () => {
  it('reads the video, stores its scenes and charges 2 workspace credits', async () => {
    const { ledger, service, stored } = build();

    const result = await service.read(scope, 'post-1');

    expect(result).toEqual({
      cached: false,
      creditsCharged: REFERENCE_SCENE_READ_CREDITS,
      durationSeconds: 12.5,
      scenes: [
        HOOK_SCENE,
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
    expect(ledger).toEqual({ held: [2], released: [], settled: [2] });
    expect(stored).toHaveLength(1);
  });

  it('serves a stored read without reading or charging again', async () => {
    const { ledger, paidCalls, service } = build({
      cached: { durationSeconds: 4, scenes: [HOOK_SCENE] },
    });

    expect(await service.read(scope, 'post-1')).toEqual({
      cached: true,
      creditsCharged: 0,
      durationSeconds: 4,
      scenes: [HOOK_SCENE],
      status: 'read',
    });
    expect(ledger).toEqual({ held: [], released: [], settled: [] });
    expect(paidCalls).toEqual([]);
  });

  it('reports a post without a video and charges nothing', async () => {
    const { ledger, service } = build({ video: null });

    expect(await service.read(scope, 'post-1')).toEqual({
      reason: 'no_video',
      status: 'unavailable',
    });
    expect(ledger.held).toEqual([]);
  });

  it('reports a post of another organization as having no video', async () => {
    const { ledger, paidCalls, service } = build({ post: null });

    expect(await service.read(scope, 'post-other')).toEqual({
      reason: 'no_video',
      status: 'unavailable',
    });
    expect(ledger.held).toEqual([]);
    expect(paidCalls).toEqual([]);
  });

  it.each([
    ['too_long', { duration: 75 }],
    ['too_large', { size: 104_857_601 }],
  ] as const)(
    'refuses a video that is %s before holding any credits',
    async (reason, options) => {
      const { ledger, paidCalls, service } = build(options);

      expect(await service.read(scope, 'post-1')).toEqual({
        reason,
        status: 'unavailable',
      });
      expect(ledger.held).toEqual([]);
      expect(paidCalls).toEqual(['probe']);
    },
  );

  it('runs nothing when the workspace cannot pay for the read', async () => {
    const { paidCalls, service, stored } = build({
      holdFails: new BusinessLogicException(
        'Insufficient credits',
        {},
        'INSUFFICIENT_CREDITS',
      ),
    });

    expect(await service.read(scope, 'post-1')).toEqual({
      reason: 'insufficient_credits',
      status: 'unavailable',
    });
    expect(paidCalls).toEqual(['probe']);
    expect(stored).toEqual([]);
  });

  it('releases the hold and stores nothing when the analysis fails', async () => {
    const { ledger, service, stored } = build({
      provider: async () => {
        throw new Error('provider down');
      },
    });

    expect(await service.read(scope, 'post-1')).toEqual({
      reason: 'read_failed',
      status: 'unavailable',
    });
    expect(ledger).toEqual({ held: [2], released: ['res-1'], settled: [] });
    expect(stored).toEqual([]);
  });

  it('releases the hold when the analyzer returns scenes outside the video', async () => {
    const { ledger, service, stored } = build({
      provider: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                scenes: [{ ...analyzerScenes.scenes[0], endSeconds: 40 }],
              }),
            },
          },
        ],
      }),
    });

    expect((await service.read(scope, 'post-1')).status).toBe('unavailable');
    expect(ledger).toEqual({ held: [2], released: ['res-1'], settled: [] });
    expect(stored).toEqual([]);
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
