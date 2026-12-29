import type { RawCutClipCompletionService } from '@api/collections/clipper-projects/services/raw-cut-clip-completion.service';
import { EditorProjectsService } from '@api/collections/editor-projects/editor-projects.service';
import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import type { PostLifecycleService } from '@api/post-lifecycle/post-lifecycle.service';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { CacheService } from '@api/services/cache/cache.service';
import type { CacheClientService } from '@api/services/cache/cache-client.service';
import type { CacheTagsService } from '@api/services/cache/cache-tags.service';
import { channelVideoActionId } from '@api/services/channel-video/channel-video.constants';
import { ChannelVideoCompletionService } from '@api/services/channel-video/channel-video-completion.service';
import type { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import type { MediaReadinessService } from '@api/services/media-readiness/media-readiness.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import {
  type VideoCompletionEvent,
  VideoCompletionService,
} from '@api/services/video-completion/video-completion.service';
import { GenerationEventWebhookService } from '@api/services/webhook-client/generation-event-webhook.service';
import type { WebhookDispatchService } from '@api/services/webhook-client/webhook-dispatch.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  EditorProjectStatus,
  IngredientStatus,
  Status,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { CHANNEL_VIDEO_GENERATION_SOURCE } from '@genfeedai/contracts/constants/channel-video.constant';
import { EDITOR_RENDERER_VERSION } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ConflictException } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';

vi.unmock('@genfeedai/prisma');

const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG = '22222222-2222-4222-8222-222222222222';
const INGREDIENT = '33333333-3333-4333-8333-333333333333';
const METADATA = '44444444-4444-4444-8444-444444444444';
const PROJECT = '55555555-5555-4555-8555-555555555555';
const COPY = '66666666-6666-4666-8666-666666666666';
const PARENT = '77777777-7777-4777-8777-777777777777';
const S3_KEY = 'ingredients/videos/resized.mp4';

const editorRender = {
  ingredientId: INGREDIENT,
  jobId: 'job-123',
  metadataId: METADATA,
  projectId: PROJECT,
  room: 'user-auth-user',
  userId: 'auth-user',
};

const renderOutput = {
  durationFrames: 300,
  durationSeconds: 10,
  fps: 30,
  height: 1080,
  rendererVersion: EDITOR_RENDERER_VERSION,
  s3Key: 'videos/output.mp4',
  size: 4096,
  url: 'https://cdn.example.com/videos/output.mp4',
  width: 1920,
};

describe('VideoCompletionService', () => {
  let service: VideoCompletionService;
  let tables: ReturnType<typeof createInMemoryTables>;
  /** Outbound generation webhooks and in-app notifications. */
  let webhooks: { organizationId: string; payload: Row }[];
  let published: { channel: string; data: Row }[];
  /** What the raw-cut clip handler was given. */
  let rawCut: unknown[];
  let pausedPosts: Row[];
  let cancelled: string[];
  let job: Row;
  let cancelError: Error | undefined;
  let databaseError: { error: string; statement: string } | undefined;
  let locks: Map<string, string>;

  beforeEach(() => {
    webhooks = [];
    published = [];
    rawCut = [];
    pausedPosts = [];
    cancelled = [];
    job = { jobId: 'job-123', state: 'active' };
    cancelError = undefined;
    databaseError = undefined;
    locks = new Map();
    tables = createInMemoryTables({
      relations: {
        ingredient: {
          metadata: { from: 'metadataId', table: 'metadata', to: 'id' },
        },
        post: {
          ingredientLinks: {
            from: 'id',
            isMany: true,
            table: 'postIngredient',
            to: 'postId',
          },
        },
      },
    });
    const prisma = createInMemoryPrisma(tables, {
      // Row locks have nothing to lock here.
      methods: () => ({ $queryRaw: async () => [] }),
      onQuery: (statement) => {
        if (databaseError?.statement === statement)
          throw new Error(databaseError.error);
      },
    }) as never;

    tables.insert('metadata', { id: METADATA });
    tables.insert('ingredient', {
      generationError: null,
      id: INGREDIENT,
      metadataId: METADATA,
      organizationId: ORG,
      status: IngredientStatus.PROCESSING,
    });

    const logger = createMockLogger();
    const moduleRef = {
      get: (token: unknown) => {
        if (token === IngredientsService) return ingredients;
        if (token === MetadataService) return metadata;
        return {};
      },
    } as unknown as ModuleRef;
    const ingredients = new IngredientsService(prisma, logger, moduleRef);
    const metadata = new MetadataService(prisma, logger);

    service = new VideoCompletionService(
      new EditorProjectsService(prisma, logger),
      {
        cancelEditorRender: async (jobId: string) => {
          if (cancelError) throw cancelError;
          cancelled.push(jobId);
        },
        getJobStatus: async () => job,
      } as unknown as FileQueueService,
      new GenerationEventWebhookService(logger, {
        dispatch: async (organizationId: string, payload: Row) => {
          webhooks.push({ organizationId, payload });
        },
      } as unknown as WebhookDispatchService),
      ingredients,
      metadata,
      new NotificationsPublisherService(
        {
          publish: async (channel: string, data: Row) => {
            published.push({ channel, data });
          },
        } as never,
        {} as never,
      ),
      {
        handleCompletion: async (event: unknown) => {
          rawCut.push(event);
          return false;
        },
        reconcileActiveClips: async () => {
          rawCut.push('reconciled');
        },
      } as unknown as RawCutClipCompletionService,
      new ChannelVideoCompletionService(
        {
          record: async () => ({}),
        } as unknown as ActivityRecorderService,
        ingredients,
        {} as MediaReadinessService,
        metadata,
        {
          transition: async (change: Row) => {
            pausedPosts.push(change);
            return { kind: 'skipped' };
          },
        } as unknown as PostLifecycleService,
        prisma,
        logger,
      ),
      new CacheService(
        {
          instance: {
            eval: async (
              _script: string,
              _keys: number,
              key: string,
              token: string,
            ) => (locks.get(key) === token && locks.delete(key) ? 1 : 0),
            set: async (key: string, token: string) => {
              if (locks.has(key)) return null;
              locks.set(key, token);
              return 'OK';
            },
          },
          isReady: true,
        } as unknown as CacheClientService,
        {} as CacheTagsService,
        logger,
      ),
      logger,
    );
  });

  const row = (table: string, id: string) =>
    tables.table(table).find((candidate) => candidate.id === id) as Row;
  const ingredient = () => row('ingredient', INGREDIENT);
  const project = () => row('editorProject', PROJECT).config as Row;
  const failure = () => (project().renderExport as Row).failure;
  const deliver = (
    event: Pick<VideoCompletionEvent, 'status'> & Partial<VideoCompletionEvent>,
  ) =>
    service.handleVideoCompletion({
      ingredientId: INGREDIENT,
      organizationId: ORG,
      timestamp: new Date().toISOString(),
      ...event,
    });
  const seedProject = (
    status = EditorProjectStatus.RENDERING,
    queuedAt = new Date().toISOString(),
  ) =>
    tables.insert('editorProject', {
      config: { renderExport: { job: editorRender, queuedAt }, status },
      id: PROJECT,
      organizationId: ORG,
    });
  const anHourAgo = () => new Date(Date.now() - 60 * 60 * 1000).toISOString();

  describe('a finished editor render', () => {
    const complete = () =>
      deliver({
        editorRender,
        result: renderOutput,
        status: Status.COMPLETED,
      });

    const expectCompleted = () => {
      expect(ingredient()).toMatchObject({
        s3Key: 'videos/output.mp4',
        status: IngredientStatus.GENERATED,
      });
      expect(row('metadata', METADATA)).toMatchObject({
        duration: 10,
        height: 1080,
        label: 'Editor Render',
        size: 4096,
        width: 1920,
      });
      expect(project().status).toBe(EditorProjectStatus.COMPLETED);
      expect(row('editorProject', PROJECT).renderedVideoId).toBe(INGREDIENT);
      expect(published).toHaveLength(1);
    };

    it('saves the output, completes the project and tells the user', async () => {
      seedProject();

      await complete();

      expectCompleted();
    });

    it('is completed by reconciliation when the event never arrived', async () => {
      seedProject();
      job = { jobId: 'job-123', result: renderOutput, state: 'completed' };

      await service.reconcileEditorRenders();

      expectCompleted();
    });

    it('fails the late output when cancellation took the project first', async () => {
      seedProject(EditorProjectStatus.CANCELLED);

      await expect(complete()).rejects.toBeInstanceOf(ConflictException);

      expect(ingredient().status).toBe(IngredientStatus.FAILED);
      expect(project().status).toBe(EditorProjectStatus.CANCELLED);
      expect(published).toEqual([]);
    });

    it('asks for a retry without failing the output when the project write fails', async () => {
      seedProject();
      databaseError = {
        error: 'database unavailable',
        statement: 'editorProject.update',
      };

      await expect(complete()).rejects.toThrow('database unavailable');

      expect(ingredient().status).toBe(IngredientStatus.GENERATED);
      expect(project().status).toBe(EditorProjectStatus.RENDERING);
      expect(published).toEqual([]);
    });

    it('leaves everything alone when another writer already ended the render', async () => {
      seedProject(EditorProjectStatus.COMPLETED);

      await expect(
        deliver({
          editorRender,
          status: Status.FAILED,
          terminalReason: 'renderer_failed',
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(ingredient().status).toBe(IngredientStatus.PROCESSING);
      expect(published).toEqual([]);
    });
  });

  describe('a render that runs too long', () => {
    it('is cancelled and recorded as timed out', async () => {
      seedProject(EditorProjectStatus.RENDERING, anHourAgo());

      await service.reconcileEditorRenders();

      expect(cancelled).toEqual(['job-123']);
      expect(project().status).toBe(EditorProjectStatus.FAILED);
      expect(failure()).toMatchObject({ reason: 'timed_out' });
      expect(ingredient().status).toBe(IngredientStatus.FAILED);
      expect(published).toHaveLength(1);
    });

    it('stays retryable when the renderer does not accept the cancellation', async () => {
      seedProject(EditorProjectStatus.RENDERING, anHourAgo());
      cancelError = new ConflictException('Editor render job is terminal');

      await service.reconcileEditorRenders();

      expect(project().status).toBe(EditorProjectStatus.RENDERING);
      expect(ingredient().status).toBe(IngredientStatus.PROCESSING);
      expect(published).toEqual([]);
    });
  });

  describe('a finished resize', () => {
    const completed = () =>
      deliver({ result: { s3Key: S3_KEY }, status: Status.COMPLETED });
    const completionWebhook = {
      organizationId: ORG,
      payload: {
        event: 'generation.completed',
        generation: { id: INGREDIENT, output: { storageKey: S3_KEY } },
      },
    };

    it.each([
      ['is still processing', IngredientStatus.PROCESSING, null],
      ['the request already settled', IngredientStatus.GENERATED, null],
      [
        'the timeout cron failed',
        IngredientStatus.FAILED,
        INGREDIENT_PROCESSING_TIMEOUT_ERROR,
      ],
    ])(
      'stores the output and reports it when the resize %s',
      async (_case, status, generationError) => {
        Object.assign(ingredient(), { generationError, status });

        await completed();

        expect(ingredient()).toMatchObject({
          generationError: null,
          s3Key: S3_KEY,
          status: IngredientStatus.GENERATED,
        });
        expect(webhooks).toMatchObject([completionWebhook]);
      },
    );

    it('keeps a resize the user cancelled failed and reports nothing', async () => {
      Object.assign(ingredient(), {
        generationError: 'Cancelled by user',
        status: IngredientStatus.FAILED,
      });

      await completed();

      expect(ingredient()).toMatchObject({
        generationError: 'Cancelled by user',
        status: IngredientStatus.FAILED,
      });
      expect(ingredient().s3Key).toBeUndefined();
      expect(webhooks).toEqual([]);
    });

    it.each([
      ['a completion', Status.COMPLETED as const],
      ['a failure', Status.FAILED as const],
    ])("ignores %s for another organization's video", async (_case, status) => {
      await deliver({
        organizationId: OTHER_ORG,
        result: { s3Key: S3_KEY },
        status,
      });

      expect(ingredient().status).toBe(IngredientStatus.PROCESSING);
      expect(webhooks).toEqual([]);
    });

    it('marks it generated without an output key and leaves the metadata alone', async () => {
      await deliver({ status: Status.COMPLETED });

      expect(ingredient().status).toBe(IngredientStatus.GENERATED);
      expect(row('metadata', METADATA)).not.toHaveProperty('duration');
    });

    it.each([
      [
        'nested metadata',
        { metadata: { duration: 10.5, height: 1080, width: 1920 } },
        { duration: 10.5, height: 1080, width: 1920 },
      ],
      [
        'top-level duration and dimensions',
        { dimensions: { height: 1920, width: 1080 }, duration: 24.2 },
        { duration: 24.2, height: 1920, width: 1080 },
      ],
    ])('saves %s', async (_case, result, expected) => {
      await deliver({ result, status: Status.COMPLETED });

      expect(row('metadata', METADATA)).toMatchObject(expected);
    });

    it('fails a processing resize and reports the reason', async () => {
      await deliver({ error: 'Invalid format', status: Status.FAILED });

      expect(ingredient().status).toBe(IngredientStatus.FAILED);
      expect(webhooks).toMatchObject([
        {
          organizationId: ORG,
          payload: {
            event: 'generation.failed',
            generation: {
              error: { message: 'Invalid format' },
              id: INGREDIENT,
            },
          },
        },
      ]);
    });

    it('ignores a failure for a resize that already completed', async () => {
      ingredient().status = IngredientStatus.GENERATED;

      await deliver({ error: 'Invalid format', status: Status.FAILED });

      expect(ingredient().status).toBe(IngredientStatus.GENERATED);
      expect(webhooks).toEqual([]);
    });

    it('asks for a retry when the video cannot be written', async () => {
      databaseError = {
        error: 'Database update failed',
        statement: 'ingredient.updateMany',
      };

      await expect(deliver({ status: Status.COMPLETED })).rejects.toThrow(
        'Database update failed',
      );

      expect(ingredient().status).toBe(IngredientStatus.PROCESSING);
      expect(webhooks).toEqual([]);
    });
  });

  it('leaves a channel copy to its own handler, which pauses the waiting posts', async () => {
    tables.insert('ingredient', {
      generationSource: CHANNEL_VIDEO_GENERATION_SOURCE,
      id: COPY,
      organizationId: ORG,
      parentId: PARENT,
      sourceActionId: channelVideoActionId(CredentialPlatform.TIKTOK, PARENT),
      status: IngredientStatus.PROCESSING,
    });
    tables.insert('post', {
      id: 'post-1',
      organizationId: ORG,
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
    tables.insert('postIngredient', { ingredientId: COPY, postId: 'post-1' });

    await deliver({
      error: 'encoder crashed',
      ingredientId: COPY,
      status: Status.FAILED,
    });

    expect(row('ingredient', COPY)).toMatchObject({
      generationError: 'The video file could not be re-encoded.',
      status: IngredientStatus.FAILED,
    });
    expect(pausedPosts).toMatchObject([
      { nextState: TargetExecutionState.PAUSED, postId: 'post-1' },
    ]);
    // The channel copy is not reported as a generation of its own.
    expect(webhooks).toEqual([]);
  });

  it('hands a raw-cut clip to the clip handler and writes no video', async () => {
    const result = { jobId: 'raw-cut-trim-clip-1', jobType: 'clip-trim' };

    await deliver({ result, status: Status.COMPLETED });

    expect(rawCut).toMatchObject([{ result }]);
    expect(ingredient().status).toBe(IngredientStatus.PROCESSING);
    expect(webhooks).toEqual([]);
  });

  it('reconciles raw-cut clips under a lock that one worker holds at a time', async () => {
    locks.set('lock:raw-cut-clip-reconciliation', 'another-worker');
    await service.reconcileRawCutClips();
    expect(rawCut).toEqual([]);

    locks.clear();
    await service.reconcileRawCutClips();

    expect(rawCut).toEqual(['reconciled']);
    expect(locks.size).toBe(0);
  });
});
