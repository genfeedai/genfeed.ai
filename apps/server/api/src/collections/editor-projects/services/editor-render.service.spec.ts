import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { EditorProjectsService } from '@api/collections/editor-projects/editor-projects.service';
import { EditorRenderService } from '@api/collections/editor-projects/services/editor-render.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import {
  CACHE_PATTERNS,
  CACHE_TAGS,
} from '@api/common/constants/cache-patterns.constants';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import type { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import type { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  EditorProjectStatus,
  EditorTrackType,
  IngredientFormat,
} from '@genfeedai/contracts';
import { EDITOR_RENDERER_VERSION } from '@genfeedai/contracts/interfaces';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';
import type { ModuleRef } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

// The Library refuses ownership IDs that are not shaped like database IDs.
const ORG = 'corganization000000000001';
const OTHER_ORG = 'corganization000000000002';
const BRAND = 'cbrand0000000000000000001';
const USER = 'cuser00000000000000000001';
const PROJECT = 'cproject00000000000000001';
const VIDEO = 'cvideo0000000000000000001';
const SECOND_VIDEO = 'cvideo0000000000000000002';
const MUSIC = 'cmusic0000000000000000001';

const user = { id: 'auth-user', userId: USER } as unknown as User;

const clip = (id: string, ingredientId: string, extra: Row = {}) => ({
  durationFrames: 150,
  effects: [],
  id,
  ingredientId,
  ingredientUrl: `https://untrusted.example/${ingredientId}`,
  sourceEndFrame: 150,
  sourceStartFrame: 0,
  startFrame: 0,
  ...extra,
});
const track = (type: EditorTrackType, clips: Row[]) => ({
  clips,
  id: `${type}-track`,
  isLocked: false,
  isMuted: false,
  name: type,
  type,
  volume: 80,
});
const videoTrack = (extra: Row = {}) =>
  track(EditorTrackType.VIDEO, [clip('video-clip', VIDEO, extra)]);
const SETTINGS = {
  backgroundColor: '#000000',
  format: IngredientFormat.LANDSCAPE,
  fps: 30,
  height: 1080,
  width: 1920,
};
const KEY = 'ingredients/videos/random%2Fsource?.mp4';

type QueuedJob = {
  id: string;
  params: {
    assetManifest: Array<{ ingredientUrl: string }>;
    editorSourceStorageKeys?: Record<string, string>;
    snapshot: {
      tracks: Array<{ clips: Array<Row>; type: string }>;
    };
  };
};

/**
 * The project, Library and notification services are real on in-memory
 * tables. The render queue, Redis and the cache are fakes.
 */
function createWorld() {
  const tables = createInMemoryTables({
    defaults: {
      editorProject: { brandId: BRAND, config: {}, tracks: [] },
      ingredient: { brandId: BRAND, organizationId: ORG },
    },
    relations: {
      ingredient: {
        metadata: { from: 'metadataId', table: 'metadata', to: 'id' },
      },
    },
  });
  const world = {
    /** Runs before each query, as `ingredient.update`; throw to fail it. */
    onQuery: (_statement: string): void => {},
    /** Answers the job ID the files service took; throw to refuse the job. */
    queue: (id: string): string => id,
  };
  const prisma = createInMemoryPrisma(tables, {
    methods: { $queryRaw: async () => [] },
    onQuery: (statement) => world.onQuery(statement),
  }) as PrismaService;
  const errors: string[] = [];
  const logger = createMockLogger({
    error: (message: string) => errors.push(message),
  });
  const jobs: QueuedJob[] = [];
  const cancelled: string[] = [];
  const events: unknown[] = [];
  const invalidated: string[] = [];
  const services = new Map<unknown, unknown>();
  const moduleRef = {
    get: (token: unknown) => services.get(token),
  } as unknown as ModuleRef;
  const ingredients = new IngredientsService(prisma, logger, moduleRef);
  services.set(IngredientsService, ingredients);
  services.set(MetadataService, new MetadataService(prisma, logger));

  const service = (isAuthorizedMediaDeliveryEnabled = false) => {
    const config = asConfigService({
      ingredientsEndpoint: 'https://cdn.genfeed.ai',
      isAuthorizedMediaDeliveryEnabled,
    });
    return new EditorRenderService(
      config,
      new EditorProjectsService(prisma, logger),
      {
        cancelEditorRender: async (jobId: string) => {
          cancelled.push(jobId);
        },
        processVideo: async (job: QueuedJob) => {
          jobs.push(job);
          return { jobId: world.queue(job.id) };
        },
      } as unknown as FileQueueService,
      ingredients,
      logger,
      new NotificationsPublisherService(
        {
          publish: async (_channel: string, event: unknown) => {
            events.push(event);
          },
        } as unknown as RedisService,
        {} as never,
      ),
      {
        invalidate: async (...keys: string[]) => {
          invalidated.push(...keys);
        },
        invalidateByTags: async (tags: string[]) => {
          invalidated.push(...tags);
        },
      } as unknown as CacheInvalidationService,
      new SharedService(moduleRef),
      new AuthorizedMediaUrlService(
        prisma,
        config,
        {} as unknown as MediaUrlService,
        logger,
      ),
    );
  };

  const rows = (table: string) => tables.table(table);
  const seedProject = (
    tracks: Row[] = [videoTrack()],
    config: Row = {},
    columns: Row = {},
  ) =>
    tables.insert('editorProject', {
      config: { settings: SETTINGS, totalDurationFrames: 300, ...config },
      id: PROJECT,
      organizationId: ORG,
      tracks,
      ...columns,
    });
  for (const [id, category] of [
    [VIDEO, 'VIDEO'],
    [SECOND_VIDEO, 'VIDEO'],
    [MUSIC, 'MUSIC'],
  ])
    tables.insert('ingredient', { category, id, s3Key: KEY });

  return {
    cancelled,
    errors,
    events,
    invalidated,
    jobs,
    output: () =>
      rows('ingredient').find(
        (row) => ![VIDEO, SECOND_VIDEO, MUSIC].includes(String(row.id)),
      ),
    project: () => rows('editorProject')[0],
    render: (statuses?: EditorProjectStatus[]) =>
      service().render(PROJECT, ORG, user, statuses),
    rows,
    seedProject,
    service,
    source: (id: string) =>
      rows('ingredient').find((row) => row.id === id) as Row,
    world,
  };
}

const configOf = (row: Row) =>
  row.config as {
    renderExport?: Row & { job?: Row };
    status?: string;
  };

describe('EditorRenderService', () => {
  let h: ReturnType<typeof createWorld>;

  beforeEach(() => {
    h = createWorld();
  });

  it('queues the pinned renderer and stores what was queued on the project', async () => {
    h.seedProject();

    const result = await h.render();

    const [job] = h.jobs;
    const output = h.output() as Row;
    expect(result).toEqual({
      jobId: job.id,
      projectId: PROJECT,
      status: 'rendering',
    });
    expect(output).toMatchObject({
      brandId: BRAND,
      category: 'VIDEO',
      organizationId: ORG,
      parentId: VIDEO,
      status: 'PROCESSING',
      userId: USER,
    });
    expect(h.rows('metadata')).toMatchObject([{ height: 1080, width: 1920 }]);
    expect(configOf(h.project()).status).toBe(EditorProjectStatus.RENDERING);
    expect(configOf(h.project()).renderExport).toMatchObject({
      job: {
        ingredientId: output.id,
        jobId: job.id,
        metadataId: output.metadataId,
        projectId: PROJECT,
        userId: 'auth-user',
      },
      rendererVersion: EDITOR_RENDERER_VERSION,
      snapshot: { projectId: PROJECT },
    });
    expect(job).toMatchObject({
      ingredientId: output.id,
      organizationId: ORG,
      params: { rendererVersion: EDITOR_RENDERER_VERSION },
      type: 'render-editor-composition',
      userId: USER,
      websocketUrl: `/videos/${output.id}`,
    });
  });

  it('replaces every clip address with one of its own and blanks those of text', async () => {
    h.seedProject([
      track(EditorTrackType.VIDEO, [
        clip('video-1', VIDEO),
        clip('video-2', SECOND_VIDEO, { startFrame: 150 }),
      ]),
      track(EditorTrackType.TEXT, [
        clip('text-1', 'untrusted-text-asset', {
          textOverlay: {
            color: '#ffffff',
            fontSize: 48,
            position: { x: 50, y: 80 },
            text: 'Launch',
          },
        }),
      ]),
      track(EditorTrackType.AUDIO, [clip('audio-1', MUSIC)]),
    ]);

    await h.render();

    const { assetManifest, snapshot } = h.jobs[0].params;
    expect(assetManifest.map((asset) => asset.ingredientUrl)).toEqual([
      `https://cdn.genfeed.ai/videos/${VIDEO}`,
      `https://cdn.genfeed.ai/videos/${SECOND_VIDEO}`,
      `https://cdn.genfeed.ai/musics/${MUSIC}`,
    ]);
    const clips = snapshot.tracks.flatMap((entry) => entry.clips);
    expect(clips.map((entry) => entry.ingredientUrl)).toEqual([
      `https://cdn.genfeed.ai/videos/${VIDEO}`,
      `https://cdn.genfeed.ai/videos/${SECOND_VIDEO}`,
      '',
      `https://cdn.genfeed.ai/musics/${MUSIC}`,
    ]);
    expect(clips[2]).toMatchObject({
      ingredientId: '',
      textOverlay: { text: 'Launch' },
    });
  });

  it('addresses an edited video under its underscore folder', async () => {
    h.source(VIDEO).category = 'VIDEO_EDIT';
    h.seedProject();

    await h.render();

    expect(h.jobs[0].params.assetManifest[0].ingredientUrl).toBe(
      `https://cdn.genfeed.ai/video_edits/${VIDEO}`,
    );
  });

  it.each([
    ['IMAGE', {}, 'image'],
    ['VIDEO', { mediaType: 'image' }, undefined],
  ])(
    'takes from the %s asset alone whether a clip is a still',
    async (category, claimed, expected) => {
      h.source(VIDEO).category = category;
      h.seedProject([videoTrack(claimed)]);

      await h.render();

      expect(h.jobs[0].params.snapshot.tracks[0].clips[0].mediaType).toBe(
        expected,
      );
    },
  );

  it('records which composition made the output', async () => {
    h.seedProject([videoTrack()], {
      composition: { id: 'product-story', version: '1' },
    });

    await h.render();

    expect(h.output()).toMatchObject({
      generationSource: 'remotion:product-story@1',
      modelUsed: EDITOR_RENDERER_VERSION,
      sourceActionId: 'remotion.composition.render',
    });
  });

  it('renders a composition only from assets of its own brand', async () => {
    h.source(VIDEO).brandId = 'cbrand0000000000000000002';
    h.seedProject([videoTrack()], {
      composition: { id: 'product-story', version: '1' },
    });

    await expect(h.render()).rejects.toThrow('Source asset');
    expect(h.jobs).toEqual([]);
  });

  it.each<[string, Row]>([
    ['of another organization', { organizationId: OTHER_ORG }],
    ['that was deleted', { isDeleted: true }],
  ])('renders nothing from an asset %s', async (_name, columns) => {
    Object.assign(h.source(VIDEO), columns);
    h.seedProject();

    await expect(h.render()).rejects.toThrow('Source asset');

    expect(h.jobs).toEqual([]);
    expect(h.output()).toBeUndefined();
    expect(configOf(h.project()).status).toBeUndefined();
  });

  it('refuses an asset that does not fit its track', async () => {
    h.source(VIDEO).category = 'MUSIC';
    h.seedProject();

    await expect(h.render()).rejects.toThrow(
      `Asset ${VIDEO} is not valid for a ${EditorTrackType.VIDEO} track.`,
    );
    expect(h.jobs).toEqual([]);
  });

  it('refuses malformed export settings before anything is written', async () => {
    h.seedProject([videoTrack()], { settings: { ...SETTINGS, width: 0 } });

    await expect(h.render()).rejects.toMatchObject({
      response: { code: 'editor_export_contract_invalid' },
    });
    expect(h.output()).toBeUndefined();
    expect(configOf(h.project()).status).toBeUndefined();
  });

  it('renders no project of another organization', async () => {
    h.seedProject([videoTrack()], {}, { organizationId: OTHER_ORG });

    await expect(h.render()).rejects.toThrow('Project');
    expect(h.jobs).toEqual([]);
  });

  it('starts one render for a project that is already rendering', async () => {
    h.seedProject();
    await h.render();

    await expect(h.render()).rejects.toThrow('Project is already rendering');

    expect(h.jobs).toHaveLength(1);
    expect(h.rows('ingredient')).toHaveLength(4);
  });

  it('renders only from the statuses the caller allows', async () => {
    h.seedProject([videoTrack()], { status: EditorProjectStatus.COMPLETED });

    await expect(h.render([EditorProjectStatus.DRAFT])).rejects.toThrow(
      'Project is already rendering',
    );
    expect(h.jobs).toEqual([]);

    await h.render([EditorProjectStatus.COMPLETED]);
    expect(h.jobs).toHaveLength(1);
  });

  it.each([
    [
      'the queue is offline',
      () => {
        throw new Error('queue offline');
      },
      'queue offline',
    ],
    [
      'the queue answers for another job',
      () => 'another-job',
      'unexpected render job ID',
    ],
  ])(
    'marks project and output failed when %s',
    async (_name, queue, message) => {
      h.world.queue = queue;
      h.seedProject();

      await expect(h.render()).rejects.toThrow(message);

      expect(configOf(h.project()).status).toBe(EditorProjectStatus.FAILED);
      expect(h.output()).toMatchObject({ status: 'FAILED' });
    },
  );

  it('reports the queue failure even when the clean-up fails too', async () => {
    h.world.queue = () => {
      h.world.onQuery = (statement) => {
        if (statement.startsWith('ingredient.update'))
          throw new Error('db down');
      };
      throw new Error('queue offline');
    };
    h.seedProject();

    await expect(h.render()).rejects.toThrow('queue offline');

    expect(configOf(h.project()).status).toBe(EditorProjectStatus.FAILED);
    expect(h.errors).toContain('Failed to clean up editor render state');
  });

  it('cancels the render, fails the output and tells the member once', async () => {
    h.seedProject();
    const { jobId } = await h.render();
    const output = h.output() as Row;
    const cancel = () => h.service().cancel(PROJECT, ORG);
    const cancelled = { jobId, projectId: PROJECT, status: 'cancelled' };

    expect(await cancel()).toEqual(cancelled);

    expect(h.cancelled).toEqual([jobId]);
    expect(configOf(h.project())).toMatchObject({
      renderExport: { failure: { reason: 'cancelled' } },
      status: EditorProjectStatus.CANCELLED,
    });
    expect(output.status).toBe('FAILED');
    expect(h.events).toMatchObject([
      {
        error: 'The render was cancelled.',
        path: expect.stringContaining(String(output.id)),
        userId: 'auth-user',
      },
    ]);
    const stale = [
      CACHE_PATTERNS.EDITOR_PROJECTS_LIST(ORG),
      CACHE_PATTERNS.EDITOR_PROJECTS_SINGLE(PROJECT),
      CACHE_PATTERNS.INGREDIENTS_LIST(ORG),
      CACHE_PATTERNS.INGREDIENTS_SINGLE(String(output.id)),
      CACHE_TAGS.EDITOR_PROJECTS,
      CACHE_TAGS.INGREDIENTS,
    ];
    expect(h.invalidated).toEqual(expect.arrayContaining(stale));

    h.invalidated.length = 0;
    output.status = 'UPLOADED';

    expect(await cancel()).toEqual(cancelled);
    expect(output.status).toBe('UPLOADED');
    expect(h.events).toHaveLength(1);
    expect(h.invalidated).toEqual(expect.arrayContaining(stale));
  });

  it('leaves a render that already finished alone', async () => {
    h.seedProject();
    await h.render();
    configOf(h.project()).status = EditorProjectStatus.COMPLETED;

    await expect(h.service().cancel(PROJECT, ORG)).rejects.toThrow(
      'Render job no longer owns this project',
    );

    expect(h.output()).toMatchObject({ status: 'PROCESSING' });
    expect(h.events).toEqual([]);
  });

  it('cancels nothing for a project without a render job or of another organization', async () => {
    h.seedProject();

    await expect(h.service().cancel(PROJECT, ORG)).rejects.toThrow(
      'Project does not have an active render job.',
    );
    await h.render();
    await expect(h.service().cancel(PROJECT, OTHER_ORG)).rejects.toThrow(
      'Project',
    );

    expect(h.cancelled).toEqual([]);
    expect(configOf(h.project()).status).toBe(EditorProjectStatus.RENDERING);
  });

  it('queues storage keys and stores neither keys nor expiring addresses', async () => {
    h.seedProject();

    await h.service(true).render(PROJECT, ORG, user);

    const { params } = h.jobs[0];
    expect(params.editorSourceStorageKeys).toEqual({ 'video-clip': KEY });
    expect(params.assetManifest[0].ingredientUrl).toBe('');
    expect(params.snapshot.tracks[0].clips[0].ingredientUrl).toBe('');
    const stored = JSON.stringify(h.project().config);
    expect(stored).not.toContain(KEY);
    expect(stored).not.toContain('SourceStorageKeys');
  });

  it('creates no output when a source has no stored file to hand out', async () => {
    h.source(VIDEO).s3Key = null;
    h.seedProject();

    await expect(h.service(true).render(PROJECT, ORG, user)).rejects.toThrow();

    expect(h.jobs).toEqual([]);
    expect(h.output()).toBeUndefined();
  });
});
