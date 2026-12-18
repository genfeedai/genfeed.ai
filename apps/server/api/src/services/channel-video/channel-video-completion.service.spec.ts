import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { MetadataService } from '@api/collections/metadata/services/metadata.service';
import type { PostLifecycleService } from '@api/post-lifecycle/post-lifecycle.service';
import { ChannelVideoCompletionService } from '@api/services/channel-video/channel-video-completion.service';
import { evaluateMediaReadiness } from '@api/services/media-readiness/media-readiness.evaluator';
import type { MediaReadinessService } from '@api/services/media-readiness/media-readiness.service';
import {
  CredentialPlatform,
  IngredientStatus,
  Status,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { MediaProbe } from '@genfeedai/contracts/api-types/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const PROBE: MediaProbe = {
  audioCodec: 'aac',
  container: 'mov,mp4,m4a,3gp,3g2,mj2',
  durationSeconds: 30,
  frameRate: 30,
  height: 1920,
  kind: 'video',
  probedAt: '2026-12-18T10:00:00.000Z',
  sizeBytes: 12_000_000,
  videoBitrate: 8_000_000,
  videoCodec: 'h264',
  width: 1080,
};

function makeHarness(
  options: { copy?: Record<string, unknown>; probe?: MediaProbe } = {},
) {
  const copy: Record<string, unknown> = {
    generationSource: 'channel-video-conversion',
    mediaProbe: options.probe ?? PROBE,
    metadataId: 'metadata-1',
    parentId: 'video-1',
    sourceActionId: `channel-video:${CredentialPlatform.INSTAGRAM}:video-1`,
    status: IngredientStatus.PROCESSING,
    ...options.copy,
  };
  const transition = vi.fn();
  const patchMetadata = vi.fn();
  const findPosts = vi.fn().mockResolvedValue([{ id: 'post-1' }]);
  const service = new ChannelVideoCompletionService(
    {
      patchAll: async (
        where: { generationError?: unknown; status?: unknown },
        data: Record<string, unknown>,
      ) => {
        if (
          where.status !== copy.status ||
          ('generationError' in where &&
            where.generationError !== copy.generationError)
        ) {
          return { modifiedCount: 0 };
        }
        Object.assign(copy, data);
        return { modifiedCount: 1 };
      },
    } as unknown as IngredientsService,
    {
      evaluatePublishReadiness: async (request: {
        platforms: CredentialPlatform[];
      }) =>
        evaluateMediaReadiness({
          assets: [
            {
              assetId: 'copy-1',
              kind: 'video',
              probe: copy.mediaProbe as MediaProbe,
            },
          ],
          platforms: request.platforms,
        }),
    } as unknown as MediaReadinessService,
    { patch: patchMetadata } as unknown as MetadataService,
    { transition } as unknown as PostLifecycleService,
    asPrismaService({
      ingredient: { findFirst: async () => copy },
      post: { findMany: findPosts },
    }),
    createMockLogger(),
  );
  const complete = (status: Status.COMPLETED | Status.FAILED) =>
    service.handleCompletion({
      error: status === Status.FAILED ? 'ffmpeg exited 1' : undefined,
      ingredientId: 'copy-1',
      organizationId: 'org-1',
      status,
    });
  return { complete, copy, findPosts, patchMetadata, transition };
}

describe('ChannelVideoCompletionService', () => {
  it('leaves a video that is not a channel copy alone', async () => {
    const { complete, copy } = makeHarness({
      copy: { generationSource: null },
    });

    await expect(complete(Status.COMPLETED)).resolves.toBe(false);
    expect(copy.status).toBe(IngredientStatus.PROCESSING);
  });

  it('finishes a compliant copy and stores its measurements', async () => {
    const { complete, copy, patchMetadata, transition } = makeHarness();

    await expect(complete(Status.COMPLETED)).resolves.toBe(true);

    expect(copy.status).toBe(IngredientStatus.GENERATED);
    expect(patchMetadata).toHaveBeenCalledWith('metadata-1', {
      duration: 30,
      height: 1920,
      size: 12_000_000,
      width: 1080,
    });
    expect(transition).not.toHaveBeenCalled();
  });

  it('pauses the waiting posts with the reason when the encode fails', async () => {
    const { complete, copy, findPosts, transition } = makeHarness();

    await expect(complete(Status.FAILED)).resolves.toBe(true);

    expect(copy).toMatchObject({
      generationError: 'The video file could not be re-encoded.',
      status: IngredientStatus.FAILED,
    });
    expect(findPosts.mock.calls[0][0].where).toMatchObject({
      ingredientLinks: { some: { ingredientId: 'copy-1' } },
      isDeleted: false,
      organizationId: 'org-1',
    });
    expect(transition).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({
          code: 'media_conversion_failed',
          isRetryable: false,
          message: expect.stringContaining('could not be re-encoded'),
        }),
        nextState: TargetExecutionState.PAUSED,
        postId: 'post-1',
      }),
    );
  });

  it('pauses every waiting post when there is more than one page', async () => {
    const { complete, findPosts, transition } = makeHarness();
    const ids = Array.from(
      { length: 130 },
      (_, index) => `post-${String(index).padStart(3, '0')}`,
    );
    findPosts.mockImplementation(
      async (query: { take: number; where: { id?: { gt: string } } }) =>
        ids
          .filter((id) => id > (query.where.id?.gt ?? ''))
          .slice(0, query.take)
          .map((id) => ({ id })),
    );

    await complete(Status.FAILED);

    expect(transition.mock.calls.map(([input]) => input.postId)).toEqual(ids);
  });

  it.each([
    ['failed encode', Status.FAILED, PROBE, 'could not be re-encoded'],
    [
      'rejected copy',
      Status.COMPLETED,
      { ...PROBE, videoBitrate: 30_000_000 },
      'still does not fit',
    ],
  ] as const)(
    'finishes pausing posts when the event of a %s is redelivered',
    async (_name, status, probe, reason) => {
      const { complete, copy, transition } = makeHarness({ probe });
      transition.mockRejectedValueOnce(new Error('database down'));

      await expect(complete(status)).rejects.toThrow('database down');
      const settled = { ...copy };
      await expect(complete(status)).resolves.toBe(true);

      expect(copy).toEqual(settled);
      expect(transition).toHaveBeenCalledTimes(2);
      expect(transition).toHaveBeenLastCalledWith(
        expect.objectContaining({
          error: expect.objectContaining({
            message: expect.stringContaining(reason),
          }),
          nextState: TargetExecutionState.PAUSED,
          postId: 'post-1',
        }),
      );
    },
  );

  it('refuses a finished copy that still breaks the limits', async () => {
    const { complete, copy, transition } = makeHarness({
      probe: { ...PROBE, videoBitrate: 30_000_000 },
    });

    await complete(Status.COMPLETED);

    expect(copy.status).toBe(IngredientStatus.REJECTED);
    expect(copy.generationError).toContain('still does not fit');
    expect(transition).toHaveBeenCalledWith(
      expect.objectContaining({ nextState: TargetExecutionState.PAUSED }),
    );
  });
});
