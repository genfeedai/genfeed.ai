import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  ActivityKey,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
} from '@genfeedai/contracts';
<<<<<<< tests-worker-services
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import {
  HIGGSFIELD_POLL_MAX_ATTEMPTS,
  REPLICATE_POLL_MAX_ATTEMPTS,
  VIDEO_PROVIDER_POLL_MAX_ATTEMPTS,
  VOYAGER_POLL_MAX_ATTEMPTS,
} from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
=======
import {
  IMAGE_GENERATION_QUEUE,
  REPLICATE_POLL_MAX_ATTEMPTS,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import * as Sentry from '@sentry/nestjs';
import { ConfigService } from '@workers/config/config.service';
>>>>>>> origin/master
import { CronIngredientsService } from '@workers/crons/ingredients/cron.ingredients.service';

type Report = {
  extra: { dispatchStates: Row; ingredientIds: string[] };
  tags: Row;
};
const reports = vi.hoisted((): unknown[] => []);
vi.mock('@sentry/nestjs', () => ({
  captureMessage: (_message: string, details: unknown) => reports.push(details),
}));

<<<<<<< tests-worker-services
const ORG = 'org-1';
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const TIMED_OUT = 'Processing timed out';
const { IMAGE, VIDEO, VOICE } = IngredientCategory;
const { FAILED, GENERATED, PROCESSING } = IngredientStatus;
=======
describe('CronIngredientsService', () => {
  let service: CronIngredientsService;
  // One mock serves the activity lookup and the recording API.
  let activitiesService: {
    findOne: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let ingredientsService: Mocked<IngredientsService>;
  let metadataService: Mocked<MetadataService>;
  let filesClientService: Mocked<FilesClientService>;
  let configService: Mocked<ConfigService>;
  let cacheService: Mocked<CacheService>;
  let loggerService: Mocked<LoggerService>;
  const prisma = {
    mediaGenerationDispatch: { findMany: vi.fn() },
    workflowNodeContinuation: { findMany: vi.fn() },
  };
  /** When a worker took each queued image job, by job id. */
  const imageJobs = new Map<string, { processedOn?: number }>();
  let replicatePollQueue: { recover: ReturnType<typeof vi.fn> };
>>>>>>> origin/master

type Reader = Record<
  string,
  Record<'findFirst' | 'findMany', (args: Row) => Promise<Row[]>>
>;

/** The cron on stored ingredients; `polls` are the provider reads it asked for. */
function createWorld() {
  const tables = createInMemoryTables({
    relations: {
      ingredient: {
        metadata: { from: 'metadataId', table: 'metadata', to: 'id' },
      },
<<<<<<< tests-worker-services
    },
=======
      {
        category: IngredientCategory.IMAGE,
        id: 'ingredient-id-4',
        metadata: null,
        metadataId: 'metadata-id-2',
      },
    ],
  };

  beforeEach(async () => {
    imageJobs.clear();
    prisma.mediaGenerationDispatch.findMany.mockReset().mockResolvedValue([]);
    prisma.workflowNodeContinuation.findMany.mockReset().mockResolvedValue([]);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CronIngredientsService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: getQueueToken(IMAGE_GENERATION_QUEUE),
          useValue: { getJob: async (id: string) => imageJobs.get(id) },
        },
        {
          provide: VideoProviderPollQueueService,
          useValue: { recover: vi.fn() },
        },
        { provide: VoyagerPollQueueService, useValue: { schedule: vi.fn() } },
        {
          provide: HiggsFieldPollQueueService,
          useValue: { schedule: vi.fn() },
        },
        {
          provide: ActivitiesService,
          useValue: {
            findOne: vi.fn(),
            update: vi.fn(),
          },
        },
        { provide: ActivityRecorderService, useExisting: ActivitiesService },
        {
          provide: IngredientsService,
          useValue: {
            findAll: vi.fn(),
            patchAll: vi.fn(),
          },
        },
        {
          provide: MetadataService,
          useValue: {
            patch: vi.fn(),
          },
        },
        {
          provide: FilesClientService,
          useValue: {
            extractMetadataFromUrl: vi.fn(),
            getPresignedDownloadUrlForObjectKey: vi.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            ingredientsEndpoint: 'https://test-ingredients',
          },
        },
        {
          provide: CacheService,
          useValue: {
            acquireLock: vi.fn().mockResolvedValue(true),
            releaseLock: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
        {
          provide: ReplicatePollQueueService,
          useValue: { recover: vi.fn().mockResolvedValue('job-1') },
        },
      ],
    }).compile();

    service = module.get<CronIngredientsService>(CronIngredientsService);
    activitiesService = module.get(ActivitiesService);
    ingredientsService = module.get(IngredientsService);
    metadataService = module.get(MetadataService);
    filesClientService = module.get(FilesClientService);
    configService = module.get(ConfigService);
    cacheService = module.get(CacheService);
    loggerService = module.get(LoggerService);
    replicatePollQueue = module.get(ReplicatePollQueueService);
>>>>>>> origin/master
  });
  const ingredients = tables.table('ingredient');
  const locks = new Set<string>();
  const polls: Row[] = [];
  const files = new Map<string, Row | Error>();
  const world = {
    onActivity: (_activity: Row): void => {},
    onQuery: (_statement: string): void => {},
    onScanned: (): void => {},
  };
  const prisma = createInMemoryPrisma(tables, {
    onQuery: (statement) => world.onQuery(statement),
  }) as Reader;
  /** The rows of a filter, less those any part of its `NOT` matches. */
  const find = async (
    { NOT, ...where }: Row,
    options: Row = {},
  ): Promise<Row[]> => {
    const spared = NOT
      ? await prisma.ingredient.findMany({ where: { OR: NOT } })
      : [];
    return prisma.ingredient.findMany({
      ...options,
      include: { metadata: true },
      where: {
        AND: [where, { id: { notIn: spared.map(({ id }) => id) } }],
      },
    });
  };
  const poll = (queue: string) => async (job: Row) => {
    polls.push({ queue, ...job });
    return `job-${polls.length}`;
  };
  const service = new CronIngredientsService(
    {
      findFailableGeneration: async (
        entityId: string,
        organizationId: string,
      ) =>
        tables
          .table('activity')
          .find(
            (row) =>
              row.entityId === entityId &&
              row.organizationId === organizationId,
          ) ?? null,
    } as never,
    {
      update: async (activity: Row, changes: Row) => {
        world.onActivity(activity);
        Object.assign(activity, changes);
      },
    } as never,
    {
      findAll: async (
        { where }: { where: Row },
        { limit, sort }: { limit: number; sort?: Row },
      ) => {
        const docs = await find(where, {
          orderBy: sort ? { id: 'asc' } : undefined,
          take: limit,
        });
        world.onScanned();
        return { docs };
      },
      patchAll: async (where: Row, changes: Row) => {
        const modifiedIds = (await find(where)).map(({ id }) => id);
        for (const row of ingredients)
          if (modifiedIds.includes(row.id)) Object.assign(row, changes);
        return { modifiedCount: modifiedIds.length, modifiedIds };
      },
    } as never,
    {
      patch: async (id: string, changes: Row) => {
        const row = tables.table('metadata').find((other) => other.id === id);
        Object.assign(row ?? {}, changes);
      },
    } as never,
    {
      extractMetadataFromUrl: async (url: string) => {
        const file = files.get(url);
        if (!file) throw new Error(`No file at ${url}`);
        if (file instanceof Error) throw file;
        return file;
      },
      getPresignedDownloadUrlForObjectKey: async (key: string) =>
        `https://signed.example/${key}`,
    } as never,
    { ingredientsEndpoint: 'https://media.example' } as never,
    {
      acquireLock: async (key: string) => {
        if (locks.has(key)) return false;
        locks.add(key);
        return true;
      },
      releaseLock: async (key: string) => {
        locks.delete(key);
      },
    } as never,
    createMockLogger(),
    { recover: poll('replicate') } as never,
    { schedule: poll('higgsfield') } as never,
    { recover: poll('video-provider') } as never,
    { schedule: poll('voyager') } as never,
    asPrismaService(prisma),
  );
  return Object.assign(world, {
    /** An ingredient made `age` ago, still processing. */
    add: (id: string, age: number, columns: Row = {}, metadata?: Row) => {
      const at = new Date(Date.now() - age);
      if (metadata)
        tables.insert('metadata', { id: `metadata-${id}`, ...metadata });
      return tables.insert('ingredient', {
        category: VIDEO,
        createdAt: at,
        id,
        metadataId: metadata ? `metadata-${id}` : null,
        organizationId: ORG,
        origin: IngredientOrigin.GENERATED,
        status: PROCESSING,
        updatedAt: at,
        ...columns,
      });
    },
    failed: () =>
      ingredients.filter(({ status }) => status === FAILED).map(({ id }) => id),
    files,
    locks,
    metadataOf: (id: string) =>
      tables.table('metadata').find((row) => row.id === `metadata-${id}`),
    polls,
    /** The reports of the last sweep. */
    reported: () => reports as Report[],
    service,
    sweep: async () => {
      reports.length = 0;
      polls.length = 0;
      await service.checkStuckProcessingIngredients();
    },
    tables,
  });
}

beforeEach(() => {
  reports.length = 0;
});

describe('failing an ingredient that hangs', () => {
  it.each([
    ['an image after 10 minutes', 11, { category: IMAGE }, true],
    ['no image before that', 9, { category: IMAGE }, false],
    ['a video after 30 minutes', 31, {}, true],
    ['no video before that', 29, {}, false],
    ['a voice after 30 minutes', 31, { category: VOICE }, true],
    // Its caller was given an hour to send the file.
    [
      'no direct upload within its hour',
      59,
      { category: IMAGE, origin: IngredientOrigin.UPLOADED },
      false,
    ],
    [
      'a direct upload after its hour',
      61,
      { category: IMAGE, origin: IngredientOrigin.UPLOADED },
      true,
    ],
    ['nothing that is finished', 45, { status: GENERATED }, false],
    ['nothing that was deleted', 45, { isDeleted: true }, false],
  ])('fails %s', async (_, minutes, columns, isFailed) => {
    const world = createWorld();
    const row = world.add('row', minutes * MINUTE, columns);
    const before = { ...row };

    await world.sweep();

    expect(row).toEqual(
      isFailed
        ? { ...before, generationError: TIMED_OUT, status: FAILED }
        : before,
    );
  });

  it.each([
    ...[
      'replicate',
      'higgsfield',
      'fal',
      'heygen',
      'fliq',
      'beatapi',
      'klingai',
      'voyager',
    ].map((externalProvider) => [
      `waits for a video ${externalProvider} accepted`,
      45 * MINUTE,
      {},
      { externalId: 'job-1', externalProvider },
      false,
    ]),
    [
      'waits for Cinema Studio, whose answer may be lost',
      45 * MINUTE,
      {},
      {
        externalId: null,
        externalProvider: 'higgsfield',
        model: MODEL_KEYS.HIGGSFIELD_CINEMA_STUDIO,
      },
      false,
    ],
    [
      'gives up on a video no provider accepted',
      45 * MINUTE,
      {},
      { externalId: null, externalProvider: 'fal' },
      true,
    ],
    [
      'gives up on an unknown provider',
      45 * MINUTE,
      {},
      { externalId: 'job-1', externalProvider: 'other' },
      true,
    ],
    [
      'gives up on an accepted video nobody asks about any more',
      15 * DAY,
      {},
      { externalId: 'job-1', externalProvider: 'fal' },
      true,
    ],
    [
      'gives up on an accepted image',
      45 * MINUTE,
      { category: IMAGE },
      { externalId: 'job-1', externalProvider: 'replicate' },
      true,
    ],
  ] as Array<[string, number, Row, Row, boolean]>)(
    '%s',
    async (_, age, columns, metadata, isFailed) => {
      const world = createWorld();
      world.add('row', age, columns, metadata);

      await world.sweep();

      expect(world.failed()).toEqual(isFailed ? ['row'] : []);
    },
  );

  it('spares a video its provider accepts at the last moment', async () => {
    const world = createWorld();
    world.add('late', 45 * MINUTE, {}, { externalProvider: 'fal' });
    world.add('lost', 45 * MINUTE);
    for (const entityId of ['late', 'lost'])
      world.tables.insert('activity', {
        entityId,
        key: ActivityKey.VIDEO_PROCESSING,
        organizationId: ORG,
        value: '{}',
      });
    world.onScanned = () => {
      Object.assign(world.metadataOf('late') ?? {}, { externalId: 'job-1' });
    };

    await world.sweep();

    expect(world.failed()).toEqual(['lost']);
    expect(world.reported().map(({ extra }) => extra.ingredientIds)).toEqual([
      ['lost'],
    ]);
    expect(world.tables.table('activity').map(({ key }) => key)).toEqual([
      ActivityKey.VIDEO_PROCESSING,
      ActivityKey.VIDEO_FAILED,
    ]);
  });

  it('closes the activity of each, whatever it holds', async () => {
    const world = createWorld();
    for (const id of ['broken', 'plain', 'voice'])
      world.add(id, 45 * MINUTE, { category: VOICE });
    world.add('foreign', 45 * MINUTE, { organizationId: 'org-2' });
    const activity = (entityId: string, value: string) =>
      world.tables.insert('activity', {
        entityId,
        key: ActivityKey.VOICE_PROCESSING,
        organizationId: ORG,
        value,
      });
    const broken = activity('broken', '{}');
    const plain = activity('plain', 'plain');
    const voice = activity(
      'voice',
      JSON.stringify({ resultId: 'voice', resultType: 'VOICE' }),
    );
    const foreign = activity('foreign', '{}');
    world.onActivity = (row) => {
      if (row === broken) throw new Error('database unavailable');
    };

    await world.sweep();

    expect(JSON.parse(String(voice.value))).toEqual({
      error: TIMED_OUT,
      ingredientId: 'voice',
      resultId: 'voice',
      resultType: 'VOICE',
    });
<<<<<<< tests-worker-services
    expect(JSON.parse(String(plain.value))).toEqual({
      error: TIMED_OUT,
      ingredientId: 'plain',
=======

    it('reports timed-out generations to Sentry with the provider and model', async () => {
      ingredientsService.findAll.mockResolvedValue({
        docs: [
          {
            category: IngredientCategory.VIDEO,
            generationStage: 'queued',
            id: 'ingredient-id-1',
            metadata: {
              externalId: 'pred-1',
              externalProvider: 'replicate',
              model: 'bytedance/seedance-2.5',
            },
            modelUsed: 'bytedance/seedance-2.5',
            status: IngredientStatus.PROCESSING,
          },
          {
            category: IngredientCategory.VIDEO,
            generationStage: 'queued',
            id: 'ingredient-id-2',
            metadata: {
              externalId: null,
              externalProvider: 'replicate',
              model: 'bytedance/seedance-2.5',
            },
            modelUsed: 'bytedance/seedance-2.5',
            status: IngredientStatus.PROCESSING,
          },
          {
            category: IngredientCategory.IMAGE,
            id: 'ingredient-id-3',
            metadata: null,
            status: IngredientStatus.PROCESSING,
          },
        ],
      } as unknown as AggregatePaginateResult<IngredientEntity>);
      ingredientsService.patchAll.mockResolvedValue({
        modifiedCount: 3,
        modifiedIds: ['ingredient-id-1', 'ingredient-id-2', 'ingredient-id-3'],
      });

      await service.checkStuckProcessingIngredients();

      expect(Sentry.captureMessage).toHaveBeenCalledTimes(2);
      expect(Sentry.captureMessage).toHaveBeenCalledWith(
        'Studio generations timed out while processing',
        {
          extra: {
            count: 2,
            dispatchStates: { accepted: 1, unrecorded: 1 },
            ingredientIds: ['ingredient-id-1', 'ingredient-id-2'],
            lastStages: ['queued'],
            modifiedCount: 3,
          },
          level: 'error',
          tags: {
            category: IngredientCategory.VIDEO,
            cron: 'ingredient-processing-timeout',
            model: 'bytedance/seedance-2.5',
            origin: 'unknown',
            provider: 'replicate',
          },
        },
      );
      expect(Sentry.captureMessage).toHaveBeenCalledWith(
        'Studio generations timed out while processing',
        expect.objectContaining({
          extra: expect.objectContaining({
            count: 1,
            dispatchStates: { unrecorded: 1 },
            ingredientIds: ['ingredient-id-3'],
          }),
          tags: {
            category: IngredientCategory.IMAGE,
            cron: 'ingredient-processing-timeout',
            model: 'unknown',
            origin: 'unknown',
            provider: 'unknown',
          },
        }),
      );
    });

    it('leaves a direct upload alone for the hour its caller was given', async () => {
      ingredientsService.findAll.mockResolvedValue({
        docs: [],
      } as unknown as AggregatePaginateResult<IngredientEntity>);

      await service.checkStuckProcessingIngredients();

      const [{ where }] = ingredientsService.findAll.mock
        .calls[0] as unknown as [
        {
          where: {
            NOT: Array<{ createdAt: { gte: Date }; origin?: IngredientOrigin }>;
          };
        },
      ];
      const kept = where.NOT.filter(
        (clause) => clause.origin === IngredientOrigin.UPLOADED,
      ).map((clause) =>
        Math.round((Date.now() - clause.createdAt.gte.getTime()) / 60_000),
      );
      expect(kept).toEqual([60]);
    });

    it('reports a stalled generation, not an upload nobody finished', async () => {
      const image = (id: string, origin: IngredientOrigin) => ({
        category: IngredientCategory.IMAGE,
        id,
        metadata: null,
        organizationId: 'org-test',
        origin,
        status: IngredientStatus.PROCESSING,
      });
      ingredientsService.findAll.mockResolvedValue({
        docs: [
          image('upload-1', IngredientOrigin.UPLOADED),
          image('generation-1', IngredientOrigin.GENERATED),
        ],
      } as unknown as AggregatePaginateResult<IngredientEntity>);
      ingredientsService.patchAll.mockResolvedValue({
        modifiedCount: 2,
        modifiedIds: ['upload-1', 'generation-1'],
      });

      await service.checkStuckProcessingIngredients();

      const reports = vi
        .mocked(Sentry.captureMessage)
        .mock.calls.map(([, context]) => {
          const { extra, tags } = context as {
            extra: { ingredientIds: string[] };
            tags: { origin: string };
          };
          return [tags.origin, extra.ingredientIds];
        });
      expect(reports).toEqual([[IngredientOrigin.GENERATED, ['generation-1']]]);
      // The upload is still closed.
      expect(ingredientsService.patchAll).toHaveBeenCalledWith(
        expect.objectContaining({ id: { in: ['upload-1', 'generation-1'] } }),
        expect.anything(),
        expect.anything(),
      );
    });

    describe('how far a timed-out generation got', () => {
      const image = (id: string, sourceActionId?: string) => ({
        category: IngredientCategory.IMAGE,
        id,
        metadata: { externalId: null, model: 'google/nano-banana-pro' },
        organizationId: 'org-test',
        sourceActionId,
        status: IngredientStatus.PROCESSING,
      });
      const claim = (
        ingredientId: string,
        sourceActionId: string,
        ingredientIds: string[],
        submission: string,
        state = 'active',
      ) => ({
        category: IngredientCategory.IMAGE,
        ingredientId,
        ingredientIds,
        organizationId: 'org-test',
        sourceActionId,
        state,
        submission,
      });
      const timeOut = async (docs: ReturnType<typeof image>[]) => {
        vi.mocked(Sentry.captureMessage).mockClear();
        ingredientsService.findAll.mockResolvedValue({
          docs,
        } as unknown as AggregatePaginateResult<IngredientEntity>);
        ingredientsService.patchAll.mockResolvedValue({
          modifiedCount: docs.length,
          modifiedIds: docs.map((doc) => doc.id),
        });
        await service.checkStuckProcessingIngredients();
        return vi.mocked(Sentry.captureMessage).mock.calls.map(
          ([, details]) =>
            details as {
              extra: { dispatchStates: Record<string, number> };
              tags: { provider: string };
            },
        );
      };

      it('separates claimed, queued, submitted and failed requests', async () => {
        prisma.mediaGenerationDispatch.findMany.mockResolvedValue([
          claim('claimed', 'action-1', ['claimed'], 'pending'),
          claim(
            'queued',
            'action-2',
            ['queued', 'queued', 'queued-2'],
            'pending',
          ),
          claim('sent', 'action-3', ['sent', 'sent'], 'started'),
          claim(
            'failed',
            'action-4',
            ['failed', 'failed'],
            'started',
            'failed',
          ),
        ]);

        const reports = await timeOut([
          image('claimed', 'action-1'),
          image('queued', 'action-2'),
          image('queued-2', 'action-2'),
          image('sent', 'action-3'),
          image('failed', 'action-4'),
          image('no-record'),
        ]);

        expect(reports.map((report) => report.extra.dispatchStates)).toEqual([
          {
            claimed: 1,
            failed: 1,
            'outcome-unknown': 1,
            queued: 2,
            unrecorded: 1,
          },
        ]);
      });

      it('separates an image job still in the queue from one a worker took', async () => {
        imageJobs.set('image-gen-waiting', {});
        imageJobs.set('image-gen-taken', { processedOn: 1 });
        imageJobs.set('image-gen-sent', { processedOn: 1 });
        prisma.mediaGenerationDispatch.findMany.mockResolvedValue([
          claim('waiting', 'action-1', ['waiting', 'waiting'], 'pending'),
          claim('taken', 'action-2', ['taken', 'taken', 'taken-2'], 'pending'),
          claim('sent', 'action-3', ['sent', 'sent'], 'started'),
        ]);

        const reports = await timeOut([
          image('waiting', 'action-1'),
          image('taken', 'action-2'),
          image('taken-2', 'action-2'),
          image('sent', 'action-3'),
        ]);

        expect(reports.map((report) => report.extra.dispatchStates)).toEqual([
          { 'outcome-unknown': 1, 'picked-up': 2, queued: 1 },
        ]);
      });

      it('names the provider of a workflow output with no receipt', async () => {
        const continuation = {
          externalId: null,
          ingredientId: 'image-1',
          organizationId: 'org-test',
          provider: 'replicate',
          status: 'PENDING_SUBMISSION',
        };
        prisma.workflowNodeContinuation.findMany.mockResolvedValue([
          continuation,
          {
            ...continuation,
            externalId: 'prediction-2',
            ingredientId: 'image-2',
            status: 'WAITING_PROVIDER',
          },
        ]);

        const reports = await timeOut([image('image-1'), image('image-2')]);

        expect(reports).toHaveLength(1);
        expect(reports[0]?.tags.provider).toBe('replicate');
        expect(reports[0]?.extra.dispatchStates).toEqual({
          accepted: 1,
          'outcome-unknown': 1,
        });
      });

      it("ignores another organization's claim on the same action", async () => {
        prisma.mediaGenerationDispatch.findMany.mockResolvedValue([
          {
            ...claim('image-1', 'action-1', ['image-1'], 'started'),
            organizationId: 'org-other',
          },
        ]);

        const [report] = await timeOut([image('image-1', 'action-1')]);

        expect(report?.extra.dispatchStates).toEqual({ unrecorded: 1 });
      });

      it('still reports when the dispatch state cannot be read', async () => {
        prisma.workflowNodeContinuation.findMany.mockRejectedValue(
          new Error('database unavailable'),
        );

        const [report] = await timeOut([image('image-1')]);

        expect(report?.extra.dispatchStates).toEqual({ unknown: 1 });
      });
    });

    it('does not report to Sentry when nothing timed out', async () => {
      ingredientsService.findAll.mockResolvedValue({
        docs: [],
      } as unknown as AggregatePaginateResult<IngredientEntity>);

      await service.checkStuckProcessingIngredients();

      expect(Sentry.captureMessage).not.toHaveBeenCalled();
    });

    it('should skip if already running', async () => {
      cacheService.acquireLock.mockResolvedValueOnce(false);

      await service.checkStuckProcessingIngredients();

      expect(loggerService.debug).toHaveBeenCalledWith(
        expect.stringContaining('lock held'),
        expect.any(String),
      );
    });

    it('should handle no stuck ingredients found', async () => {
      ingredientsService.findAll.mockResolvedValue({
        docs: [],
      } as unknown as AggregatePaginateResult<IngredientEntity>);

      await service.checkStuckProcessingIngredients();

      expect(ingredientsService.patchAll).not.toHaveBeenCalled();
      expect(loggerService.debug).toHaveBeenCalledWith(
        expect.stringContaining('No stuck processing ingredients found'),
        expect.any(String),
      );
    });

    it('should handle errors gracefully', async () => {
      const error = new Error('Database error');
      ingredientsService.findAll.mockRejectedValue(error);

      await service.checkStuckProcessingIngredients();

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('Ingredient timeout check cycle failed'),
        error,
        expect.any(String),
      );
>>>>>>> origin/master
    });
    expect([broken, plain, voice, foreign].map(({ key }) => key)).toEqual([
      ActivityKey.VOICE_PROCESSING,
      ActivityKey.VOICE_FAILED,
      ActivityKey.VOICE_FAILED,
      ActivityKey.VOICE_PROCESSING,
    ]);
  });

  it('works on one sweep at a time and frees the next one after a fault', async () => {
    const world = createWorld();
    world.add('row', 45 * MINUTE);
    world.onQuery = () => {
      throw new Error('database unavailable');
    };
    await world.sweep();
    expect(world.locks.size).toBe(0);
    world.onQuery = () => {};

    world.locks.add('cron:ingredients:stuck');
    await world.sweep();
    expect(world.failed()).toEqual([]);

    world.locks.clear();
    await world.sweep();
    expect(world.failed()).toEqual(['row']);
    expect(world.locks.size).toBe(0);
  });

  it('counts what a manual run found and failed', async () => {
    const world = createWorld();
    expect(await world.service.triggerTimeoutCheck()).toEqual({
      found: 0,
      updated: 0,
    });
    world.add('one', 45 * MINUTE);
    world.add('two', 45 * MINUTE);

    expect(await world.service.triggerTimeoutCheck()).toEqual({
      found: 2,
      updated: 2,
    });
    expect(world.failed()).toEqual(['one', 'two']);
  });
});

describe('reporting what timed out', () => {
  it('sends one report per provider and model, and none for uploads', async () => {
    const world = createWorld();
    const model = 'bytedance/seedance-2.5';
    for (const id of ['video-1', 'video-2'])
      world.add(
        id,
        45 * MINUTE,
        { generationStage: 'queued', modelUsed: model },
        { externalId: null, externalProvider: 'replicate' },
      );
    world.add('image', 45 * MINUTE, { category: IMAGE });
    world.add('upload', 2 * 60 * MINUTE, {
      origin: IngredientOrigin.UPLOADED,
    });

    await world.sweep();

    const cron = 'ingredient-processing-timeout';
    expect(world.reported()).toEqual([
      {
        extra: {
          count: 2,
          dispatchStates: { unrecorded: 2 },
          ingredientIds: ['video-1', 'video-2'],
          lastStages: ['queued'],
          modifiedCount: 4,
        },
        level: 'error',
        tags: {
          category: VIDEO,
          cron,
          model,
          origin: IngredientOrigin.GENERATED,
          provider: 'replicate',
        },
      },
      {
        extra: {
          count: 1,
          dispatchStates: { unrecorded: 1 },
          ingredientIds: ['image'],
          lastStages: ['unknown'],
          modifiedCount: 4,
        },
        level: 'error',
        tags: {
          category: IMAGE,
          cron,
          model: 'unknown',
          origin: IngredientOrigin.GENERATED,
          provider: 'unknown',
        },
      },
    ]);
    expect(world.failed()).toContain('upload');
  });

  it('says nothing when nothing timed out', async () => {
    const world = createWorld();
    world.add('row', MINUTE);

    await world.sweep();

    expect(world.reported()).toEqual([]);
  });

  it('tells claimed, queued, sent and failed requests apart', async () => {
    const world = createWorld();
    for (const [id, sourceActionId] of [
      ['claimed', 'action-1'],
      ['queued', 'action-2'],
      ['queued-2', 'action-2'],
      ['sent', 'action-3'],
      ['failed', 'action-4'],
      ['foreign', 'action-5'],
      ['no-record', null],
    ])
      world.add(String(id), 45 * MINUTE, { category: IMAGE, sourceActionId });
    // A claim lists its own output, then every output that was admitted.
    for (const [sourceActionId, ingredientIds, columns] of [
      ['action-1', ['claimed'], {}],
      ['action-2', ['queued', 'queued', 'queued-2'], {}],
      ['action-3', ['sent', 'sent'], { submission: 'started' }],
      [
        'action-4',
        ['failed', 'failed'],
        { state: 'failed', submission: 'started' },
      ],
      [
        'action-5',
        ['foreign'],
        { organizationId: 'org-2', submission: 'started' },
      ],
    ] as Array<[string, string[], Row]>)
      world.tables.insert('mediaGenerationDispatch', {
        category: IMAGE,
        ingredientId: ingredientIds[0],
        ingredientIds,
        organizationId: ORG,
        sourceActionId,
        state: 'active',
        submission: 'pending',
        ...columns,
      });

    await world.sweep();

    expect(world.reported().map(({ extra }) => extra.dispatchStates)).toEqual([
      {
        claimed: 1,
        failed: 1,
        'outcome-unknown': 1,
        queued: 2,
        unrecorded: 2,
      },
    ]);
  });

  it('names the provider a workflow step was sent to', async () => {
    const world = createWorld();
    for (const [ingredientId, externalId, status] of [
      ['image-1', null, 'PENDING_SUBMISSION'],
      ['image-2', 'prediction-2', 'WAITING_PROVIDER'],
      ['image-3', null, 'PROVIDER_FAILED'],
    ]) {
      world.add(String(ingredientId), 45 * MINUTE, { category: IMAGE });
      world.tables.insert('workflowNodeContinuation', {
        externalId,
        ingredientId,
        organizationId: ORG,
        provider: 'replicate',
        status,
      });
    }

    await world.sweep();

    expect(world.reported()).toEqual([
      expect.objectContaining({
        extra: expect.objectContaining({
          dispatchStates: { accepted: 1, failed: 1, 'outcome-unknown': 1 },
        }),
        tags: expect.objectContaining({ provider: 'replicate' }),
      }),
    ]);
  });

  it('still reports when it cannot read how far a request got', async () => {
    const world = createWorld();
    world.add('row', 45 * MINUTE);
    world.onQuery = (statement) => {
      if (statement === 'workflowNodeContinuation.findMany')
        throw new Error('database unavailable');
    };

    await world.sweep();

    expect(world.reported().map(({ extra }) => extra.dispatchStates)).toEqual([
      { unknown: 1 },
    ]);
  });
});

describe('asking the provider about a request that timed out', () => {
  const accepted = (externalProvider: string, externalId = 'job-1') => ({
    externalId,
    externalProvider,
  });

  it.each([
    [
      'replicate',
      'replicate',
      REPLICATE_POLL_MAX_ATTEMPTS,
      { category: VIDEO },
    ],
    ['higgsfield', 'higgsfield', HIGGSFIELD_POLL_MAX_ATTEMPTS, {}],
    ['voyager', 'voyager', VOYAGER_POLL_MAX_ATTEMPTS, {}],
    ...['fal', 'heygen', 'fliq', 'beatapi', 'klingai'].map(
      (provider): [string, string, number, Row] => [
        provider,
        'video-provider',
        VIDEO_PROVIDER_POLL_MAX_ATTEMPTS,
        { provider },
      ],
    ),
  ])(
    'asks %s once, with no further attempts',
    async (provider, queue, attempt, extra) => {
      const world = createWorld();
      world.add('waiting', 45 * MINUTE, {}, accepted(provider));
      world.add(
        'given-up',
        13 * DAY,
        { generationError: TIMED_OUT, status: FAILED },
        accepted(provider, 'job-2'),
      );

      await world.sweep();

      const job = { attempt, organizationId: ORG, queue, ...extra };
      expect(world.polls).toEqual([
        { ...job, externalId: 'job-2', ingredientId: 'given-up' },
        { ...job, externalId: 'job-1', ingredientId: 'waiting' },
      ]);
    },
  );

  it('reads one output of a Replicate batch', async () => {
    const world = createWorld();
    world.add(
      'image',
      45 * MINUTE,
      { category: IMAGE },
      accepted('replicate', 'prediction-2_3'),
    );

    await world.sweep();

    expect(world.polls).toEqual([
      expect.objectContaining({
        category: IMAGE,
        externalId: 'prediction-2',
        outputIndex: 3,
      }),
    ]);
  });

  it.each([
    ['that has no provider id', {}, { externalId: null }],
    ['that belongs to nobody', { organizationId: null }, {}],
    [
      'that still has time',
      { createdAt: new Date(), updatedAt: new Date() },
      {},
    ],
    ['after two weeks', { createdAt: new Date(0), updatedAt: new Date(0) }, {}],
    ['that is finished', { status: GENERATED }, {}],
    [
      'that failed for a known reason',
      { generationError: 'Refused', status: FAILED },
      {},
    ],
    ['that was deleted', { isDeleted: true }, {}],
  ])('does not ask about a request %s', async (_, columns, metadata) => {
    const world = createWorld();
    for (const provider of ['replicate', 'higgsfield', 'voyager', 'fal'])
      world.add(provider, 45 * MINUTE, columns, {
        ...accepted(provider),
        ...metadata,
      });

    await world.sweep();

    expect(world.polls).toEqual([]);
  });

  it.each(['replicate', 'higgsfield', 'fal'])(
    'gets through a long %s list in turns, then starts again',
    async (provider) => {
      const world = createWorld();
      for (let index = 0; index < 150; index += 1)
        world.add(
          `row-${String(index).padStart(3, '0')}`,
          45 * MINUTE,
          {},
          accepted(provider, `job-${index}`),
        );
      const asked: Array<[unknown, number]> = [];

      for (let sweep = 0; sweep < 3; sweep += 1) {
        await world.sweep();
        asked.push([world.polls[0]?.ingredientId, world.polls.length]);
      }

      expect(asked).toEqual([
        ['row-000', 100],
        ['row-100', 50],
        ['row-000', 100],
      ]);
    },
  );
});

describe('filling in missing media dimensions', () => {
  const size = { height: 1080, size: 1024, width: 1920 };
  const VIDEO_URL = 'https://media.example/videos/row';
  const addMedia = (
    world: ReturnType<typeof createWorld>,
    columns: Row = {},
    metadata: Row = {},
  ) => world.add('row', DAY, { status: GENERATED, ...columns }, metadata);

  it.each([
    [
      // The folder is the lower-case plural of the category.
      'a video by its id',
      {},
      VIDEO_URL,
      { ...size, duration: 45, hasAudio: true },
    ],
    [
      'an image by its id',
      { category: IMAGE },
      'https://media.example/images/row',
      size,
    ],
    [
      'a file by its stored key',
      { category: IMAGE, s3Key: 'ingredients/images/abc' },
      'https://signed.example/ingredients/images/abc',
      size,
    ],
  ])('reads %s', async (_, columns, url, expected) => {
    const world = createWorld();
    addMedia(world, columns);
    world.files.set(url, { ...size, duration: 45, hasAudio: true });

    await world.service.triggerMetadataRefresh();

    const {
      createdAt: _createdAt,
      id: _id,
      isDeleted: _isDeleted,
      updatedAt: _updatedAt,
      ...stored
    } = world.metadataOf('row') ?? {};
    expect(stored).toEqual(expected);
    expect(world.locks.size).toBe(0);
  });

  it.each([
    [{ height: 0, width: 1920 }, true],
    [{ height: 1080, width: null }, true],
    [{ height: 10, width: 10 }, false],
  ])('replaces %o: %s', async (metadata, isReplaced) => {
    const world = createWorld();
    addMedia(world, {}, metadata);
    world.files.set(VIDEO_URL, size);

    await world.service.refreshMissingMetadataDimensions();

    expect(world.metadataOf('row')).toMatchObject(isReplaced ? size : metadata);
  });

  it.each([
    [{ status: PROCESSING }],
    [{ isDeleted: true }],
    [{ category: VOICE }],
  ])('leaves %o alone', async (columns) => {
    const world = createWorld();
    addMedia(world, columns);
    for (const folder of ['videos', 'voices'])
      world.files.set(`https://media.example/${folder}/row`, size);

    await world.service.refreshMissingMetadataDimensions();

    expect(world.metadataOf('row')?.width).toBeUndefined();
  });

  it.each([
    ['cannot be read', new Error('Network error')],
    ['has no valid size', { height: 0, size: 1024, width: 1920 }],
  ])('goes on when a file %s', async (_, file) => {
    const world = createWorld();
    addMedia(world);
    world.add('other', DAY, { status: GENERATED }, {});
    world.files.set(VIDEO_URL, file);
    world.files.set('https://media.example/videos/other', size);

    await world.service.refreshMissingMetadataDimensions();

    expect(world.metadataOf('row')?.width).toBeUndefined();
    expect(world.metadataOf('row')?.size).toBeUndefined();
    expect(world.metadataOf('other')).toMatchObject(size);
  });

  it('works on one refresh at a time and frees the next one after a fault', async () => {
    const world = createWorld();
    addMedia(world);
    world.files.set(VIDEO_URL, size);
    world.onQuery = () => {
      throw new Error('database unavailable');
    };
    await world.service.refreshMissingMetadataDimensions();
    expect(world.locks.size).toBe(0);
    world.onQuery = () => {};

    world.locks.add('cron:ingredients:metadata');
    await world.service.refreshMissingMetadataDimensions();
    expect(world.metadataOf('row')?.width).toBeUndefined();

    world.locks.clear();
    await world.service.refreshMissingMetadataDimensions();
    expect(world.metadataOf('row')).toMatchObject(size);
  });
});
