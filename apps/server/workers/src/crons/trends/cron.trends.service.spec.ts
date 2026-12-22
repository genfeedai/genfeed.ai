import { TrendsService } from '@api/collections/trends/services/trends.service';
import {
  NICHE_REFRESH_START_DELAY_MS,
  SCOPED_REFRESH_START_DELAY_MS,
  TRENDS_MAINTENANCE_ACTION_IDS,
  TRENDS_MAINTENANCE_WORKFLOW_IDS,
} from '@api/collections/trends/services/trends-maintenance-workflow-definition';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { WorkflowExecutionTrigger } from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { BadRequestException, HttpException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigService } from '@workers/config/config.service';
import { CronTrendsService } from '@workers/crons/trends/cron.trends.service';
import { TrendIngestionHealthService } from '@workers/services/trend-ingestion-health.service';
import { pagedDelegate } from '@workers/testing/paged-delegate';

type CapturedAction = (request: {
  input: Record<string, unknown>;
}) => Promise<unknown> | unknown;

describe('CronTrendsService', () => {
  let service: CronTrendsService;
  let actions: Map<string, CapturedAction>;
  let moduleAccess: { assertAccess: ReturnType<typeof vi.fn> };
  let config: { isDevSchedulersEnabled: boolean };
  let queue: { queueSystemWorkflow: ReturnType<typeof vi.fn> };
  let trends: Record<string, ReturnType<typeof vi.fn>>;
  let prisma: {
    credential: { findMany: ReturnType<typeof vi.fn> };
    trendPreferences: { findMany: ReturnType<typeof vi.fn> };
  };
  let workflowRunner: {
    registerAction: ReturnType<typeof vi.fn>;
    registerWorkflow: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    actions = new Map();
    moduleAccess = { assertAccess: vi.fn().mockResolvedValue(undefined) };
    config = { isDevSchedulersEnabled: true };
    queue = {
      queueSystemWorkflow: vi.fn().mockResolvedValue('job-1'),
    };
    prisma = {
      credential: { findMany: vi.fn().mockResolvedValue([]) },
      trendPreferences: { findMany: vi.fn().mockResolvedValue([]) },
    };
    trends = {
      claimBrandNicheRefresh: vi.fn().mockResolvedValue(true),
      fetchAndCacheHashtags: vi.fn().mockResolvedValue(0),
      fetchAndCacheBrandNicheVideos: vi.fn().mockResolvedValue(0),
      fetchAndCachePlatformTrends: vi.fn().mockResolvedValue([]),
      fetchAndCacheSounds: vi.fn().mockResolvedValue(0),
      fetchAndCacheTrends: vi.fn().mockResolvedValue([{ id: 'trend-1' }]),
      fetchAndCacheViralVideos: vi.fn().mockResolvedValue(0),
      hasBrandReadRecently: vi.fn().mockResolvedValue(true),
      getGlobalCorpusStats: vi
        .fn()
        .mockResolvedValue({ activeTrends: 0, referenceRecords: 0 }),
      markExpiredHashtagsAsHistorical: vi.fn().mockResolvedValue(0),
      markExpiredSoundsAsHistorical: vi.fn().mockResolvedValue(0),
      markExpiredTrendsAsHistorical: vi.fn().mockResolvedValue(0),
      markExpiredVideosAsHistorical: vi.fn().mockResolvedValue(0),
      precomputeGlobalTrendSourcePreview: vi.fn().mockResolvedValue({}),
    };
    workflowRunner = {
      registerAction: vi.fn((id: string, action: CapturedAction) => {
        actions.set(id, action);
      }),
      registerWorkflow: vi.fn(),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CronTrendsService,
        {
          provide: TrendIngestionHealthService,
          useValue: {
            checkMissedWindows: vi.fn().mockResolvedValue(undefined),
          },
        },
        { provide: OrganizationModuleAccessService, useValue: moduleAccess },
        { provide: TrendsService, useValue: trends },
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigService, useValue: config },
        { provide: WorkflowExecutionQueueService, useValue: queue },
        {
          provide: SystemWorkflowRunnerService,
          useValue: workflowRunner,
        },
        {
          provide: LoggerService,
          useValue: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
        },
      ],
    }).compile();
    service = module.get(CronTrendsService);
    service.onModuleInit();
  });

  it('queues one immutable refresh graph per three-day window', async () => {
    // 2026-08-29 is Unix day 20694, the first day of window 6898.
    await service.refreshGlobalTrends(new Date('2026-08-29T00:15:00.000Z'));
    expect(queue.queueSystemWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalId: TRENDS_MAINTENANCE_WORKFLOW_IDS.REFRESH,
        trigger: WorkflowExecutionTrigger.SCHEDULED,
      }),
      'trends-refresh-6898',
      {
        attempts: 3,
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
      },
    );
    expect(queue.queueSystemWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalId: TRENDS_MAINTENANCE_WORKFLOW_IDS.SCOPED_REFRESH,
      }),
      'trends-scoped-refresh-6898',
      {
        attempts: 3,
        delayMs: SCOPED_REFRESH_START_DELAY_MS,
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
      },
    );
    expect(trends.fetchAndCacheTrends).not.toHaveBeenCalled();
  });

  it('queues only the brand niche refresh on the two days between refreshes', async () => {
    await service.refreshGlobalTrends(new Date('2026-08-30T00:15:00.000Z'));
    await service.refreshGlobalTrends(new Date('2026-08-31T00:15:00.000Z'));
    expect(queue.queueSystemWorkflow.mock.calls).toEqual(
      ['2026-08-30', '2026-08-31'].map((day) => [
        expect.objectContaining({
          canonicalId: TRENDS_MAINTENANCE_WORKFLOW_IDS.NICHE_REFRESH,
          trigger: WorkflowExecutionTrigger.SCHEDULED,
        }),
        `trends-niche-refresh-${day}`,
        {
          attempts: 3,
          delayMs: NICHE_REFRESH_START_DELAY_MS,
          dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
        },
      ]),
    );
  });

  it('keeps one niche refresh job per UTC day when the schedule fires twice', async () => {
    await service.refreshGlobalTrends(new Date('2026-08-30T00:15:00.000Z'));
    await service.refreshGlobalTrends(new Date('2026-08-30T23:59:00.000Z'));
    expect(
      new Set(
        queue.queueSystemWorkflow.mock.calls.map((call: unknown[]) => call[1]),
      ),
    ).toEqual(new Set(['trends-niche-refresh-2026-08-30']));
  });

  it('runs again exactly three days later across a month end', async () => {
    await service.refreshGlobalTrends(new Date('2026-08-29T00:15:00.000Z'));
    await service.refreshGlobalTrends(new Date('2026-09-01T00:15:00.000Z'));
    const keys = queue.queueSystemWorkflow.mock.calls.map(
      (call: unknown[]) => call[1],
    );
    expect(keys).toEqual([
      'trends-niche-refresh-2026-08-29',
      'trends-refresh-6898',
      'trends-scoped-refresh-6898',
      'trends-niche-refresh-2026-09-01',
      'trends-refresh-6899',
      'trends-scoped-refresh-6899',
    ]);
  });

  it('retains preview warmup as an action-backed workflow step', async () => {
    const action = actions.get(
      TRENDS_MAINTENANCE_ACTION_IDS.PRECOMPUTE_PREVIEW,
    );
    await action?.({ input: {} });
    expect(trends.precomputeGlobalTrendSourcePreview).toHaveBeenCalledOnce();
  });

  it('registers no empty-corpus backfill workflow that can fan out paid actors', () => {
    const registeredIds = workflowRunner.registerWorkflow.mock.calls.map(
      ([definition]) => definition.canonicalId,
    );

    expect(registeredIds).toEqual([
      TRENDS_MAINTENANCE_WORKFLOW_IDS.DATASET_TASK,
      TRENDS_MAINTENANCE_WORKFLOW_IDS.REFRESH,
      TRENDS_MAINTENANCE_WORKFLOW_IDS.SCOPED_TASK,
      TRENDS_MAINTENANCE_WORKFLOW_IDS.SCOPED_REFRESH,
      TRENDS_MAINTENANCE_WORKFLOW_IDS.NICHE_REFRESH,
    ]);
    expect(actions.has(TRENDS_MAINTENANCE_ACTION_IDS.FETCH_GLOBAL)).toBe(true);
  });

  it('discovers each connected platform scope once for native enrichment', async () => {
    prisma.credential.findMany.mockResolvedValue([
      {
        brandId: 'brand-1',
        organizationId: 'org-1',
        platform: 'TIKTOK',
      },
    ]);
    const action = actions.get(TRENDS_MAINTENANCE_ACTION_IDS.DISCOVER_SCOPED);

    await expect(action?.({ input: {} })).resolves.toEqual({
      items: [
        {
          brandId: 'brand-1',
          organizationId: 'org-1',
          platform: 'tiktok',
        },
      ],
    });
    expect(prisma.trendPreferences.findMany).not.toHaveBeenCalled();
  });

  it.each([
    [{}, 'linkedin'],
    [{ dataset: 'niche-videos' }, 'tiktok'],
  ])(
    'schedules nothing for an organization without paid Discovery (%o)',
    async (input, platform) => {
      prisma.credential.findMany.mockResolvedValue(
        ['org-1', 'org-2'].map((organizationId) => ({
          brandId: `brand-${organizationId}`,
          organizationId,
          platform: platform.toUpperCase(),
        })),
      );
      moduleAccess.assertAccess.mockImplementation(
        async (organizationId: string) => {
          if (organizationId === 'org-2')
            throw new HttpException(
              {
                code: 'ORGANIZATION_MODULE_SUBSCRIPTION_REQUIRED',
                moduleId: 'discovery',
              },
              403,
            );
        },
      );
      const action = actions.get(TRENDS_MAINTENANCE_ACTION_IDS.DISCOVER_SCOPED);

      await expect(action?.({ input })).resolves.toEqual({
        items: [expect.objectContaining({ organizationId: 'org-1', platform })],
      });
    },
  );

  it('schedules one niche video search per brand with niche keywords or a TikTok account', async () => {
    prisma.credential.findMany.mockResolvedValue([
      { brandId: 'brand-1', organizationId: 'org-1', platform: 'TIKTOK' },
      { brandId: 'brand-2', organizationId: 'org-2', platform: 'TIKTOK' },
    ]);
    prisma.trendPreferences.findMany.mockResolvedValue([
      {
        brandId: 'brand-2',
        config: { keywords: ['ai influencers'] },
        organizationId: 'org-2',
      },
      { brandId: 'brand-3', config: { keywords: [] }, organizationId: 'org-3' },
    ]);
    const action = actions.get(TRENDS_MAINTENANCE_ACTION_IDS.DISCOVER_SCOPED);

    await expect(
      action?.({ input: { dataset: 'niche-videos' } }),
    ).resolves.toEqual({
      items: [
        {
          brandId: 'brand-1',
          dataset: 'niche-videos',
          organizationId: 'org-1',
          platform: 'tiktok',
        },
        {
          brandId: 'brand-2',
          dataset: 'niche-videos',
          organizationId: 'org-2',
          platform: 'tiktok',
        },
      ],
    });
    expect(prisma.credential.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isConnected: true,
          isDeleted: false,
          platform: { in: ['TIKTOK'] },
        }),
      }),
    );
  });

  it('schedules no niche video search for a brand that did not read its trends this week', async () => {
    prisma.credential.findMany.mockResolvedValue([
      { brandId: 'brand-1', organizationId: 'org-1', platform: 'TIKTOK' },
    ]);
    prisma.trendPreferences.findMany.mockResolvedValue([
      {
        brandId: 'brand-2',
        config: { keywords: ['ai influencers'] },
        organizationId: 'org-2',
      },
      {
        brandId: 'brand-4',
        config: { hashtags: ['#ai'] },
        organizationId: 'org-4',
      },
    ]);
    trends.hasBrandReadRecently.mockImplementation(
      async (_organizationId: string, brandId: string) => brandId === 'brand-4',
    );
    const action = actions.get(TRENDS_MAINTENANCE_ACTION_IDS.DISCOVER_SCOPED);

    await expect(
      action?.({ input: { dataset: 'niche-videos' } }),
    ).resolves.toEqual({
      items: [
        {
          brandId: 'brand-4',
          dataset: 'niche-videos',
          organizationId: 'org-4',
          platform: 'tiktok',
        },
      ],
    });
  });

  it('refreshes a brand niche video task without the native trend refresh', async () => {
    const action = actions.get(TRENDS_MAINTENANCE_ACTION_IDS.FETCH_SCOPED);
    await expect(
      action?.({
        input: {
          task: {
            brandId: 'brand-1',
            dataset: 'niche-videos',
            organizationId: 'org-1',
            platform: 'tiktok',
          },
        },
      }),
    ).resolves.toEqual({ count: 0, platform: 'tiktok' });

    expect(trends.fetchAndCacheBrandNicheVideos).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
    );
    expect(trends.fetchAndCachePlatformTrends).not.toHaveBeenCalled();
  });

  it('buys no second niche search for a brand whose search is already claimed', async () => {
    trends.claimBrandNicheRefresh.mockResolvedValue(false);
    const action = actions.get(TRENDS_MAINTENANCE_ACTION_IDS.FETCH_SCOPED);
    await expect(
      action?.({
        input: {
          task: {
            brandId: 'brand-1',
            dataset: 'niche-videos',
            organizationId: 'org-1',
            platform: 'tiktok',
          },
        },
      }),
    ).resolves.toEqual({ count: 0, platform: 'tiktok' });

    expect(trends.claimBrandNicheRefresh).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
    );
    expect(trends.fetchAndCacheBrandNicheVideos).not.toHaveBeenCalled();
  });

  it('refreshes a connected scope through native providers without Apify fallback', async () => {
    const action = actions.get(TRENDS_MAINTENANCE_ACTION_IDS.FETCH_SCOPED);
    await action?.({
      input: {
        task: {
          brandId: 'brand-1',
          organizationId: 'org-1',
          platform: 'instagram',
        },
      },
    });

    expect(trends.fetchAndCachePlatformTrends).toHaveBeenCalledWith(
      'instagram',
      'org-1',
      'brand-1',
      { allowApifyFallback: false },
    );
  });

  it('rejects an invalid dataset task with a framework exception', async () => {
    const action = actions.get(TRENDS_MAINTENANCE_ACTION_IDS.FETCH_DATASET);

    await expect(
      action?.({ input: { task: { dataset: 'unknown' } } }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an invalid scoped task with a framework exception', async () => {
    const action = actions.get(TRENDS_MAINTENANCE_ACTION_IDS.FETCH_SCOPED);

    await expect(
      action?.({ input: { task: { platform: 'instagram' } } }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('does not queue when local schedulers are disabled', async () => {
    config.isDevSchedulersEnabled = false;
    await service.refreshGlobalTrends(new Date('2026-08-29T00:15:00.000Z'));
    expect(queue.queueSystemWorkflow).not.toHaveBeenCalled();
  });

  it('plans every connected scope without reading more than a page at once', async () => {
    const credentials = pagedDelegate(
      Array.from({ length: 250 }, (_, index) => ({
        brandId: `brand-${Math.floor(index / 2)}`,
        id: `credential-${String(index).padStart(3, '0')}`,
        organizationId: 'org-1',
        platform: 'TIKTOK',
      })),
      'id',
    );
    prisma.credential.findMany.mockImplementation(credentials.findMany);

    const result = (await actions.get(
      TRENDS_MAINTENANCE_ACTION_IDS.DISCOVER_SCOPED,
    )?.({ input: {} })) as { items: { brandId: string }[] };

    expect(Math.max(...credentials.pageSizes)).toBeLessThanOrEqual(100);
    // Two accounts of one platform on a brand are one scope.
    expect(result.items).toHaveLength(125);
  });

  it('finds niche brands beyond the first page of trend preferences', async () => {
    const preferences = pagedDelegate(
      Array.from({ length: 250 }, (_, index) => ({
        brandId: `brand-${index}`,
        config: index % 50 === 49 ? { keywords: ['running'] } : {},
        id: `preference-${String(index).padStart(3, '0')}`,
        organizationId: 'org-1',
      })),
      'id',
    );
    prisma.trendPreferences.findMany.mockImplementation(preferences.findMany);

    const result = (await actions.get(
      TRENDS_MAINTENANCE_ACTION_IDS.DISCOVER_SCOPED,
    )?.({ input: { dataset: 'niche-videos' } })) as {
      items: { brandId: string }[];
    };

    expect(result.items.map(({ brandId }) => brandId)).toEqual(
      [49, 99, 149, 199, 249].map((index) => `brand-${index}`),
    );
    expect(Math.max(...preferences.pageSizes)).toBeLessThanOrEqual(100);
  });
});
