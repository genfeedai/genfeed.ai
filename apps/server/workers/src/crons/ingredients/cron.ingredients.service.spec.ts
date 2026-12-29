import { ActivitiesService } from '@api/collections/activities/services/activities.service';
import type { IngredientEntity } from '@api/collections/ingredients/entities/ingredient.entity';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import type { AggregatePaginateResult } from '@api/helpers/types/aggregate-paginate-result';
import { HiggsFieldPollQueueService } from '@api/queues/higgsfield-poll/higgsfield-poll-queue.service';
import { ReplicatePollQueueService } from '@api/queues/replicate-poll/replicate-poll-queue.service';
import { VideoProviderPollQueueService } from '@api/queues/video-provider-poll/video-provider-poll-queue.service';
import { VoyagerPollQueueService } from '@api/queues/voyager-poll/voyager-poll-queue.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { CacheService } from '@api/services/cache/cache.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  ActivityKey,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
} from '@genfeedai/contracts';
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
import { CronIngredientsService } from '@workers/crons/ingredients/cron.ingredients.service';
import type { Mocked } from 'vitest';

vi.mock('@sentry/nestjs', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));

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

  const mockStuckIngredients = {
    docs: [
      {
        createdAt: new Date(Date.now() - 60 * 60 * 1000), // 1 hour ago
        id: 'ingredient-id-1',
        status: IngredientStatus.PROCESSING,
      },
      {
        createdAt: new Date(Date.now() - 45 * 60 * 1000), // 45 minutes ago
        id: 'ingredient-id-2',
        status: IngredientStatus.PROCESSING,
      },
    ],
  };

  const mockIngredientsNeedingRefresh = {
    docs: [
      {
        category: IngredientCategory.VIDEO,
        id: 'ingredient-id-3',
        metadata: null,
        metadataId: 'metadata-id-1',
      },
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
  });

  afterEach(() => {
    activitiesService.findOne.mockReset();
    activitiesService.update.mockReset();
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('checkStuckProcessingIngredients', () => {
    it.each([{ ids: [] }, { ids: ['ingredient-id-2'] }])(
      'reports and fails only activities won by the timeout write (%j)',
      async ({ ids }) => {
        const docs = mockStuckIngredients.docs.map((row) => ({
          ...row,
          category: IngredientCategory.VIDEO,
          userId: 'user-test',
          organizationId: 'org-test',
        }));
        ingredientsService.findAll
          .mockResolvedValue({
            docs: [],
          } as unknown as AggregatePaginateResult<IngredientEntity>)
          .mockResolvedValueOnce({
            docs,
          } as unknown as AggregatePaginateResult<IngredientEntity>);
        const result = { modifiedCount: ids.length, modifiedIds: ids };
        ingredientsService.patchAll.mockResolvedValue(result);
        Object.assign(activitiesService, {
          findFailableGeneration: async (id: string, organizationId: string) =>
            organizationId === 'org-test'
              ? { id, key: ActivityKey.VIDEO_PROCESSING, value: '{}' }
              : null,
        });
        await service.checkStuckProcessingIngredients();
        expect(
          activitiesService.update.mock.calls.map(([row]) => row.id),
        ).toEqual(ids);
        if (!ids.length) {
          expect(Sentry.captureMessage).not.toHaveBeenCalled();
        } else {
          expect(Sentry.captureMessage).toHaveBeenCalledWith(
            'Studio generations timed out while processing',
            expect.objectContaining({
              extra: expect.objectContaining({ ingredientIds: ids, count: 1 }),
            }),
          );
        }
        expect(cacheService.releaseLock).toHaveBeenCalled();
      },
    );

    it('closes the activity of a voice that hung', async () => {
      const activity = {
        id: 'activity-voice',
        key: ActivityKey.VOICE_PROCESSING,
        value: JSON.stringify({
          ingredientId: 'voice-1',
          resultId: 'voice-1',
          resultType: 'VOICE',
        }),
      };
      ingredientsService.findAll
        .mockResolvedValue({
          docs: [],
        } as unknown as AggregatePaginateResult<IngredientEntity>)
        .mockResolvedValueOnce({
          docs: [
            {
              category: IngredientCategory.VOICE,
              createdAt: new Date(Date.now() - 45 * 60 * 1000),
              id: 'voice-1',
              organizationId: 'org-test',
              status: IngredientStatus.PROCESSING,
              userId: 'user-test',
            },
          ],
        } as unknown as AggregatePaginateResult<IngredientEntity>);
      ingredientsService.patchAll.mockResolvedValue({
        modifiedCount: 1,
        modifiedIds: ['voice-1'],
      });
      Object.assign(activitiesService, {
        findFailableGeneration: async (id: string) =>
          activity.value.includes(id) ? { ...activity } : null,
      });
      activitiesService.update.mockImplementation(
        async (_row: unknown, change: Partial<typeof activity>) =>
          Object.assign(activity, change),
      );

      await service.checkStuckProcessingIngredients();

      expect(activity.key).toBe(ActivityKey.VOICE_FAILED);
      expect(JSON.parse(activity.value)).toEqual({
        error: 'Processing timed out',
        ingredientId: 'voice-1',
        resultId: 'voice-1',
        resultType: 'VOICE',
      });
    });

    it('should find and mark stuck ingredients as FAILED', async () => {
      ingredientsService.findAll.mockResolvedValue(
        mockStuckIngredients as unknown as AggregatePaginateResult<IngredientEntity>,
      );
      ingredientsService.patchAll.mockResolvedValue({
        modifiedCount: 2,
      } as unknown as { modifiedCount: number });

      await service.checkStuckProcessingIngredients();

      expect(ingredientsService.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            isDeleted: false,
            // An image is failed after 10 minutes, anything else after 30.
            OR: [
              {
                category: IngredientCategory.IMAGE,
                createdAt: { lt: expect.any(Date) },
              },
              { createdAt: { lt: expect.any(Date) } },
            ],
            status: IngredientStatus.PROCESSING,
          }),
        }),
        expect.objectContaining({
          limit: 100,
          pagination: false,
        }),
      );
      const [{ where }] = ingredientsService.findAll.mock
        .calls[0] as unknown as [
        { where: { OR: Array<{ createdAt: { lt: Date } }> } },
      ];
      const [imageCutoff, otherCutoff] = where.OR.map(
        (clause) => Date.now() - clause.createdAt.lt.getTime(),
      );
      expect(Math.round(imageCutoff / 60_000)).toBe(10);
      expect(Math.round(otherCutoff / 60_000)).toBe(30);

      expect(ingredientsService.patchAll).toHaveBeenCalledWith(
        expect.objectContaining({
          id: { in: ['ingredient-id-1', 'ingredient-id-2'] },
          isDeleted: false,
          NOT: expect.arrayContaining([
            expect.objectContaining({
              metadata: expect.objectContaining({
                is: expect.objectContaining({ externalId: { not: null } }),
              }),
            }),
          ]),
          status: IngredientStatus.PROCESSING,
        }),
        {
          generationError: 'Processing timed out',
          status: IngredientStatus.FAILED,
        },
        { returnIds: true },
      );

      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('Checking for stuck processing ingredients'),
        expect.any(String),
      );

      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('Found 2 stuck processing ingredients'),
        expect.any(Object),
      );
    });

    it.each([
      ['spares a Replicate upscale', 'replicate', 45 * 60 * 1000, []],
      ['spares a fal generation', 'fal', 45 * 60 * 1000, []],
      ['spares a HeyGen lip sync', 'heygen', 45 * 60 * 1000, []],
      [
        'fails a job with no saved provider',
        null,
        45 * 60 * 1000,
        ['workflow-video'],
      ],
      [
        'fails a fal generation nobody asks about after 14 days',
        'fal',
        15 * 24 * 60 * 60 * 1000,
        ['workflow-video'],
      ],
    ])(
      'past the 30-minute timeout, %s',
      async (_case, externalProvider, ageMs, failedIds) => {
        const createdAt = new Date(Date.now() - ageMs);
        interface AcceptedVideoFilter {
          category?: string;
          createdAt?: { gte: Date };
          metadata?: {
            is: {
              externalId: { not: null };
              externalProvider: { in: string[] };
            };
          };
        }
        // The stored row answers the sweep's own exemptions.
        ingredientsService.findAll.mockImplementation((async (query: {
          where: { NOT?: AcceptedVideoFilter[] };
        }) => {
          const isSpared = query.where.NOT?.some(
            ({ category, createdAt: window, metadata }) =>
              category === IngredientCategory.VIDEO &&
              (!window || createdAt >= window.gte) &&
              externalProvider !== null &&
              metadata?.is.externalProvider?.in.includes(externalProvider),
          );
          const isTimeoutSweep = query.where.NOT !== undefined;
          return {
            docs:
              isTimeoutSweep && !isSpared
                ? [
                    {
                      category: IngredientCategory.VIDEO,
                      createdAt,
                      id: 'workflow-video',
                      metadata: { externalId: 'job-1', externalProvider },
                      status: IngredientStatus.PROCESSING,
                    },
                  ]
                : [],
          };
        }) as never);
        const failed: string[] = [];
        ingredientsService.patchAll.mockImplementation((async (where: {
          id: { in: string[] };
        }) => {
          failed.push(...where.id.in);
          return { modifiedCount: where.id.in.length, modifiedIds: [] };
        }) as never);

        await service.checkStuckProcessingIngredients();

        expect(failed).toEqual(failedIds);
      },
    );

    describe('timed-out prediction recovery', () => {
      const timedOut = (id: string, externalId: string) => ({
        category: IngredientCategory.IMAGE,
        id,
        metadata: { externalId },
        organizationId: 'org-1',
      });
      const respond = (recovery: unknown[]) =>
        ingredientsService.findAll.mockImplementation((async (query: {
          where: { metadata?: { is?: { externalProvider?: string } } };
        }) =>
          query.where.metadata?.is?.externalProvider === 'replicate'
            ? { docs: recovery }
            : { docs: [] }) as never);

      it('reads the provider status once for each timed-out Replicate prediction, including old ones', async () => {
        respond([
          timedOut('ingredient-old', 'pred-1'),
          timedOut('ingredient-batch', 'pred-2_3'),
        ]);

        await service.checkStuckProcessingIngredients();

        expect(ingredientsService.findAll).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              OR: [
                { status: IngredientStatus.PROCESSING },
                {
                  status: IngredientStatus.FAILED,
                  generationError: 'Processing timed out',
                },
              ],
              isDeleted: false,
              metadata: {
                is: {
                  externalId: { not: null },
                  externalProvider: 'replicate',
                },
              },
            }),
          }),
          expect.any(Object),
        );
        // The ceiling attempt keeps the processor to one read per sweep.
        expect(replicatePollQueue.recover).toHaveBeenCalledWith({
          attempt: REPLICATE_POLL_MAX_ATTEMPTS,
          category: IngredientCategory.IMAGE,
          externalId: 'pred-1',
          ingredientId: 'ingredient-old',
          organizationId: 'org-1',
        });
        expect(replicatePollQueue.recover).toHaveBeenCalledWith({
          attempt: REPLICATE_POLL_MAX_ATTEMPTS,
          category: IngredientCategory.IMAGE,
          externalId: 'pred-2',
          ingredientId: 'ingredient-batch',
          organizationId: 'org-1',
          outputIndex: 3,
        });
      });

      it('skips a timed-out ingredient with no provider id or no organization', async () => {
        respond([
          { ...timedOut('ingredient-a', 'pred-1'), organizationId: null },
          { ...timedOut('ingredient-b', 'pred-2'), metadata: null },
        ]);

        await service.checkStuckProcessingIngredients();

        expect(replicatePollQueue.recover).not.toHaveBeenCalled();
      });

      it('releases the lock and logs when recovery fails', async () => {
        ingredientsService.findAll.mockRejectedValue(new Error('db down'));

        await service.checkStuckProcessingIngredients();

        expect(loggerService.error).toHaveBeenCalled();
        expect(cacheService.releaseLock).toHaveBeenCalled();
      });
    });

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
    });
  });

  describe('triggerTimeoutCheck', () => {
    it('should return found and updated counts', async () => {
      ingredientsService.findAll.mockResolvedValue(
        mockStuckIngredients as unknown as AggregatePaginateResult<IngredientEntity>,
      );
      ingredientsService.patchAll.mockResolvedValue({
        modifiedCount: 2,
      } as unknown as { modifiedCount: number });

      const result = await service.triggerTimeoutCheck();

      expect(result).toEqual({
        found: 2,
        updated: 2,
      });
    });

    it('should return zeros when no stuck ingredients found', async () => {
      ingredientsService.findAll.mockResolvedValue({
        docs: [],
      } as unknown as AggregatePaginateResult<IngredientEntity>);

      const result = await service.triggerTimeoutCheck();

      expect(result).toEqual({
        found: 0,
        updated: 0,
      });
    });
  });

  describe('refreshMissingMetadataDimensions', () => {
    it('should refresh metadata for ingredients with missing dimensions', async () => {
      ingredientsService.findAll.mockResolvedValue(
        mockIngredientsNeedingRefresh as unknown as AggregatePaginateResult<IngredientEntity>,
      );
      filesClientService.extractMetadataFromUrl.mockResolvedValue({
        duration: 30,
        hasAudio: true,
        height: 1080,
        size: 1024000,
        width: 1920,
      });
      metadataService.patch.mockResolvedValue({} as unknown as MetadataEntity);

      await service.refreshMissingMetadataDimensions();

      expect(ingredientsService.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          include: { metadata: true },
          where: expect.objectContaining({
            category: {
              in: [IngredientCategory.VIDEO, IngredientCategory.IMAGE],
            },
            isDeleted: false,
            status: IngredientStatus.GENERATED,
          }),
        }),
        expect.objectContaining({
          limit: 50,
          pagination: false,
        }),
      );

      expect(filesClientService.extractMetadataFromUrl).toHaveBeenCalledTimes(
        2,
      );
      expect(metadataService.patch).toHaveBeenCalledTimes(2);

      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining(
          'Checking for completed ingredients with missing dimensions',
        ),
        expect.any(String),
      );
    });

    it('reads media through its stored object key when it has one', async () => {
      filesClientService.getPresignedDownloadUrlForObjectKey.mockResolvedValue(
        'https://s3.test/signed',
      );
      filesClientService.extractMetadataFromUrl.mockResolvedValue({
        height: 1080,
        width: 1920,
      });
      metadataService.patch.mockResolvedValue({} as unknown as MetadataEntity);
      ingredientsService.findAll.mockResolvedValue({
        docs: [
          {
            category: IngredientCategory.IMAGE,
            id: 'ing-keyed',
            metadata: { height: 0, id: 'meta-1', width: 0 },
            metadataId: 'meta-1',
            s3Key: 'ingredients/images/abc',
          },
        ],
      } as unknown as AggregatePaginateResult<IngredientEntity>);

      await service.refreshMissingMetadataDimensions();

      expect(
        filesClientService.getPresignedDownloadUrlForObjectKey,
      ).toHaveBeenCalledWith('ingredients/images/abc');
      expect(filesClientService.extractMetadataFromUrl).toHaveBeenCalledWith(
        'https://s3.test/signed',
      );
    });

    it('should update video metadata with duration and hasAudio', async () => {
      const videoIngredient = {
        docs: [
          {
            category: IngredientCategory.VIDEO,
            id: 'ingredient-id-5',
            metadata: null,
            metadataId: 'metadata-id-5',
          },
        ],
      };

      ingredientsService.findAll.mockResolvedValue(
        videoIngredient as unknown as AggregatePaginateResult<IngredientEntity>,
      );
      filesClientService.extractMetadataFromUrl.mockResolvedValue({
        duration: 45,
        hasAudio: true,
        height: 1080,
        size: 1024000,
        width: 1920,
      });

      await service.refreshMissingMetadataDimensions();

      expect(metadataService.patch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          duration: 45,
          hasAudio: true,
          height: 1080,
          size: 1024000,
          width: 1920,
        }),
      );
    });

    // Regression: IngredientCategory labels are SCREAMING_SNAKE, but every
    // upload writes to a lower-cased plural folder. The raw `${category}s`
    // interpolation asked the files service for `VIDEOs/<id>`, a key that
    // never exists, so this cron could never backfill real dimensions.
    it('lower-cases a SCREAMING_SNAKE category when building the ingredient URL', async () => {
      const videoIngredient = {
        docs: [
          {
            category: IngredientCategory.VIDEO,
            id: 'ingredient-id-7',
            metadata: null,
            metadataId: 'metadata-id-7',
          },
        ],
      };

      ingredientsService.findAll.mockResolvedValue(
        videoIngredient as unknown as AggregatePaginateResult<IngredientEntity>,
      );
      filesClientService.extractMetadataFromUrl.mockResolvedValue({
        duration: 45,
        hasAudio: true,
        height: 1080,
        size: 1024000,
        width: 1920,
      });

      await service.refreshMissingMetadataDimensions();

      expect(filesClientService.extractMetadataFromUrl).toHaveBeenCalledWith(
        'https://test-ingredients/videos/ingredient-id-7',
      );
    });

    it('should not update duration and hasAudio for images', async () => {
      const imageIngredient = {
        docs: [
          {
            category: IngredientCategory.IMAGE,
            id: 'ingredient-id-6',
            metadata: null,
            metadataId: 'metadata-id-6',
          },
        ],
      };

      ingredientsService.findAll.mockResolvedValue(
        imageIngredient as unknown as AggregatePaginateResult<IngredientEntity>,
      );
      filesClientService.extractMetadataFromUrl.mockResolvedValue({
        height: 1080,
        size: 512000,
        width: 1920,
      });

      await service.refreshMissingMetadataDimensions();

      expect(metadataService.patch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          height: 1080,
          size: 512000,
          width: 1920,
        }),
      );

      const patchCall = metadataService.patch.mock.calls[0][1];
      expect(patchCall).not.toHaveProperty('duration');
      expect(patchCall).not.toHaveProperty('hasAudio');
    });

    it('should skip if already running', async () => {
      cacheService.acquireLock.mockResolvedValueOnce(false);

      await service.refreshMissingMetadataDimensions();

      expect(loggerService.debug).toHaveBeenCalledWith(
        expect.stringContaining('lock held'),
        expect.any(String),
      );
    });

    it('should handle no ingredients needing refresh', async () => {
      ingredientsService.findAll.mockResolvedValue({
        docs: [],
      } as unknown as AggregatePaginateResult<IngredientEntity>);

      await service.refreshMissingMetadataDimensions();

      expect(filesClientService.extractMetadataFromUrl).not.toHaveBeenCalled();
      expect(metadataService.patch).not.toHaveBeenCalled();
      expect(loggerService.debug).toHaveBeenCalledWith(
        expect.stringContaining('No ingredients with missing dimensions found'),
        expect.any(String),
      );
    });

    it('should handle invalid dimensions gracefully', async () => {
      const singleIngredient = {
        docs: [mockIngredientsNeedingRefresh.docs[0]],
      };

      ingredientsService.findAll.mockResolvedValue(
        singleIngredient as unknown as AggregatePaginateResult<IngredientEntity>,
      );
      filesClientService.extractMetadataFromUrl.mockResolvedValue({
        height: 0,
        size: 1024000,
        width: 0,
      });

      await service.refreshMissingMetadataDimensions();

      expect(metadataService.patch).not.toHaveBeenCalled();
      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('Could not extract valid dimensions'),
        expect.any(Object),
      );
    });

    it('should handle errors gracefully', async () => {
      const error = new Error('Database error');
      ingredientsService.findAll.mockRejectedValue(error);

      await service.refreshMissingMetadataDimensions();

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('Metadata refresh cycle failed'),
        error,
        expect.any(String),
      );
    });

    it('should handle individual ingredient errors', async () => {
      const singleIngredient = {
        docs: [mockIngredientsNeedingRefresh.docs[0]],
      };

      ingredientsService.findAll.mockResolvedValue(
        singleIngredient as unknown as AggregatePaginateResult<IngredientEntity>,
      );
      filesClientService.extractMetadataFromUrl.mockRejectedValue(
        new Error('Network error'),
      );

      await service.refreshMissingMetadataDimensions();

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to refresh metadata'),
        expect.any(Error),
        expect.any(String),
      );
    });
  });

  describe('triggerMetadataRefresh', () => {
    it('should trigger metadata refresh manually', async () => {
      ingredientsService.findAll.mockResolvedValue({
        docs: [],
      } as unknown as AggregatePaginateResult<IngredientEntity>);

      const result = await service.triggerMetadataRefresh();

      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('triggered manually'),
      );
      expect(result).toEqual({
        failed: 0,
        found: 0,
        succeeded: 0,
      });
    });
  });

  describe('service initialization', () => {
    it('should initialize with all required services', () => {
      expect(service).toBeDefined();
      expect(ingredientsService).toBeDefined();
      expect(metadataService).toBeDefined();
      expect(filesClientService).toBeDefined();
      expect(configService).toBeDefined();
      expect(cacheService).toBeDefined();
      expect(loggerService).toBeDefined();
    });
  });
});
