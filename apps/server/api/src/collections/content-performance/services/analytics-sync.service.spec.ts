import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import { rowsMatchingPlatformWhere } from '@api/action-origin/youtube-rows.testing';
import type {
  ServerBrandMemorySync,
  ServerLogger,
  ServerPrisma,
} from '@api/server.dependencies';
import {
  createInMemoryPrisma,
  createInMemoryTables,
} from '@api/shared/testing/in-memory-tables';
import { getActionDefinition } from '@genfeedai/actions';
import { compileActionContract } from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import { PerformanceSource } from '../schemas/content-performance.schema';
import {
  type AnalyticsSyncOptions,
  AnalyticsSyncService,
} from './analytics-sync.service';

const NOW = new Date('2026-08-01T00:00:00.000Z');

function contractFor(actionId: string) {
  const action = getActionDefinition(actionId);
  if (!action) throw new Error(`Missing action ${actionId}`);
  return compileActionContract(actionId, {
    inputSchema: action.inputSchema as Readonly<Record<string, unknown>>,
    outputSchema: action.outputSchema as Readonly<Record<string, unknown>>,
  });
}

const PROVENANCE = {
  nodeId: 'node',
  runId: 'run',
  workflowId: 'workflow',
  workflowVersionId: 'version',
};

describe('AnalyticsSyncService action operations', () => {
  const analyticsFindMany = vi.fn();
  const postFindMany = vi.fn();
  const performanceUpsert = vi.fn();
  const performanceFindFirst = vi.fn();
  const logger = {
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  } satisfies ServerLogger;
  const brandMemorySync = {
    detectThresholdAlerts: vi.fn(),
    syncPostPerformance: vi.fn(),
  } satisfies ServerBrandMemorySync;
  const prisma = {
    contentPerformance: {
      upsert: performanceUpsert,
      findFirst: performanceFindFirst,
      groupBy: async () => [],
    },
    post: { findMany: postFindMany },
    postAnalytics: { findMany: analyticsFindMany },
  } as unknown as ServerPrisma;
  let service: AnalyticsSyncService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new AnalyticsSyncService(prisma, brandMemorySync, logger);
    analyticsFindMany.mockResolvedValue([]);
    postFindMany.mockResolvedValue([]);
    performanceUpsert.mockResolvedValue({ id: 'performance-1' });
    performanceFindFirst.mockResolvedValue(null);
    brandMemorySync.detectThresholdAlerts.mockResolvedValue([]);
    brandMemorySync.syncPostPerformance.mockResolvedValue(undefined);
  });

  it('discovers a bounded tenant-scoped action input', async () => {
    analyticsFindMany.mockResolvedValue([
      {
        brandId: 'brand-1',
        date: NOW,
        id: 'analytics-1',
        platform: 'instagram',
        postId: 'post-1',
        clicks: 7,
        totalComments: 5,
        totalLikes: 10,
        totalSaves: 2,
        totalShares: 3,
        totalViews: 1000,
        userId: 'user-1',
      },
    ]);
    postFindMany.mockResolvedValue([
      {
        brandId: 'brand-1',
        category: null,
        description: '\nThe opening hook\nFull post content',
        promptUsed: 'Verified generation prompt',
        generationId: 'generation-1',
        id: 'post-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    ]);

    const result = await service.discoverItems({ organizationId: 'org-1' });

    expect(result.items).toEqual([
      expect.objectContaining({
        brandId: 'brand-1',
        clicks: 7,
        hookUsed: 'The opening hook',
        promptUsed: 'Verified generation prompt',
        generationId: 'generation-1',
        measuredAt: NOW.toISOString(),
        organizationId: 'org-1',
        postId: 'post-1',
        views: 1000,
      }),
    ]);
    expect(result.items[0]).not.toHaveProperty('contentRunId');
    expect(Object.values(result.items[0] ?? {})).not.toContain(undefined);
    expect(postFindMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        isDeleted: false,
        organizationId: 'org-1',
      }),
    });
  });

  it('uses post text as prompt fallback and leaves missing provenance absent', async () => {
    analyticsFindMany.mockResolvedValue([
      { id: 'analytics-1', brandId: 'brand-1', postId: 'post-1', date: NOW },
    ]);
    postFindMany.mockResolvedValue([
      {
        id: 'post-1',
        brandId: 'brand-1',
        description: '\nActual hook\nActual body',
      },
    ]);
    const result = await service.discoverItems({ organizationId: 'org-1' });
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        hookUsed: 'Actual hook',
        promptUsed: 'Actual hook\nActual body',
      }),
    );
    expect(result.items[0]).not.toHaveProperty('generationId');
    postFindMany.mockResolvedValue([
      { id: 'post-1', brandId: 'brand-1', description: '' },
    ]);
    const empty = await service.discoverItems({ organizationId: 'org-1' });
    expect(empty.items[0]).not.toHaveProperty('hookUsed');
    expect(empty.items[0]).not.toHaveProperty('promptUsed');
  });

  it('never fabricates clicks or revenue the provider did not report', async () => {
    analyticsFindMany.mockResolvedValue([
      {
        brandId: 'brand-1',
        clicks: null,
        date: NOW,
        id: 'analytics-1',
        platform: 'tiktok',
        postId: 'post-1',
        totalComments: 5,
        totalLikes: 10,
        totalSaves: 0,
        totalShares: 0,
        totalViews: 100,
      },
    ]);
    postFindMany.mockResolvedValue([
      { brandId: 'brand-1', description: 'Hook', id: 'post-1' },
    ]);
    const { items } = await service.discoverItems({ organizationId: 'org-1' });
    expect(items[0]).not.toHaveProperty('clicks');

    await service.persistItem('org-1', items[0]);
    const write = performanceUpsert.mock.calls[0][0];
    expect(write.create).not.toHaveProperty('revenue');
    expect(write.create.data.clicks).toBeUndefined();
    expect(write.create).toMatchObject({
      data: { hookUsed: 'Hook', platform: 'tiktok', views: 100 },
      performanceScore: 100,
      platform: 'tiktok',
    });
    await expect(
      service.persistItem('org-1', { ...items[0], clicks: 'many' }),
    ).rejects.toThrow('clicks must be a finite number');
  });

  it('fails discovery when a record cannot resolve its tenant post', async () => {
    analyticsFindMany.mockResolvedValue([
      {
        brandId: 'brand-1',
        date: NOW,
        id: 'analytics-1',
        postId: 'post-1',
      },
    ]);

    await expect(
      service.discoverItems({ organizationId: 'org-1' }),
    ).rejects.toThrow('requires a tenant-scoped post and brand');
  });

  it('persists exactly one analytics item and propagates write failures', async () => {
    const item = {
      brandId: 'brand-1',
      clicks: 0,
      comments: 5,
      likes: 10,
      measuredAt: NOW.toISOString(),
      organizationId: 'org-1',
      postId: 'post-1',
      saves: 2,
      shares: 3,
      sourceAnalyticsId: 'analytics-1',
      views: 1000,
    };

    await expect(service.persistItem('org-1', item)).resolves.toEqual({
      contentPerformanceId: 'analytics-sync:analytics-1',
      item: expect.objectContaining(item),
    });
    expect(performanceUpsert).toHaveBeenCalledWith({
      create: expect.objectContaining({
        engagementRate: 2,
        id: 'analytics-sync:analytics-1',
        performanceScore: 20,
        source: PerformanceSource.API,
      }),
      update: expect.objectContaining({
        engagementRate: 2,
        data: expect.objectContaining({
          likes: 10,
          views: 1000,
          engagementRate: 2,
        }),
      }),
      where: {
        id: 'analytics-sync:analytics-1',
        organizationId: 'org-1',
        isDeleted: false,
      },
    });

    await service.persistItem('org-1', { ...item, likes: 30 });
    expect(performanceUpsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          id: 'analytics-sync:analytics-1',
          organizationId: 'org-1',
          isDeleted: false,
        },
        update: expect.objectContaining({ likes: 30, engagementRate: 4 }),
      }),
    );

    await service.persistItem('org-1', {
      ...item,
      impressions: 4000,
      platform: 'TWITTER',
    });
    expect(performanceUpsert.mock.lastCall?.[0].create).toMatchObject({
      data: { engagementRate: 0.5, views: 1000 },
      engagementRate: 0.5,
      views: 1000,
    });

    performanceFindFirst.mockResolvedValueOnce(null);
    performanceUpsert.mockRejectedValueOnce(new Error('write failed'));
    await expect(service.persistItem('org-1', item)).rejects.toThrow(
      'write failed',
    );
  });

  it.each([
    ['with impressions', { impressions: 4000 }],
    ['without impressions', {}],
  ])(
    'passes a row %s through the contracts the engine enforces',
    async (_label, metrics) => {
      analyticsFindMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          date: NOW,
          id: 'analytics-1',
          platform: 'twitter',
          postId: 'post-1',
          totalComments: 5,
          totalLikes: 10,
          totalSaves: 2,
          totalShares: 3,
          totalViews: 1000,
          userId: 'user-1',
          ...metrics,
        },
      ]);
      postFindMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          category: 'TEXT',
          description: 'Post',
          id: 'post-1',
          isDeleted: false,
          organizationId: 'org-1',
          userId: 'user-1',
        },
      ]);

      const discovered = await service.discoverItems({
        brandId: 'brand-1',
        organizationId: 'org-1',
      });
      expect(discovered.items).toHaveLength(1);
      contractFor('analytics.generic.discover').validateOutput(
        { ...discovered, continuations: [] },
        PROVENANCE,
      );
      for (const item of discovered.items) {
        const persist = contractFor('analytics.generic.persist');
        persist.validateInput({ item }, PROVENANCE);
        persist.validateOutput(
          await service.persistItem('org-1', item),
          PROVENANCE,
        );
      }
    },
  );

  it("stores YouTube's own counters without a rate or score of ours", async () => {
    await service.persistItem('org-1', {
      brandId: 'brand-1',
      clicks: 0,
      comments: 5,
      likes: 10,
      measuredAt: NOW.toISOString(),
      organizationId: 'org-1',
      platform: 'youtube',
      postId: 'post-1',
      saves: 2,
      shares: 3,
      sourceAnalyticsId: 'analytics-1',
      views: 1000,
    });

    expect(performanceUpsert.mock.calls[0]?.[0]?.create).toMatchObject({
      engagementRate: null,
      likes: 10,
      performanceScore: null,
      views: 1000,
    });
  });

  it('runs memory sync and alert detection as separate fail-closed operations', async () => {
    const persisted = {
      contentPerformanceId: 'performance-1',
      item: {
        brandId: 'brand-1',
        clicks: 0,
        comments: 5,
        likes: 10,
        measuredAt: NOW.toISOString(),
        organizationId: 'org-1',
        postId: 'post-1',
        saves: 2,
        shares: 3,
        sourceAnalyticsId: 'analytics-1',
        views: 1000,
      },
    };
    brandMemorySync.detectThresholdAlerts.mockResolvedValue([
      { type: 'spike' },
    ]);

    await service.syncItemMemory('org-1', persisted);
    await expect(service.detectItemAlerts('org-1', persisted)).resolves.toEqual(
      { alerts: 1, contentPerformanceId: 'performance-1' },
    );
    expect(brandMemorySync.syncPostPerformance).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      'post-1',
    );
    expect(logger.warn).toHaveBeenCalledWith(
      'Engagement spike detected for brand=brand-1',
      expect.objectContaining({ type: 'spike' }),
    );
  });

  it('keeps last-sync lookup tenant scoped', async () => {
    await expect(service.getLastSyncDate('org-1')).resolves.toBeNull();
    expect(performanceFindFirst).toHaveBeenCalledWith({
      orderBy: { createdAt: 'desc' },
      where: expect.objectContaining({
        isDeleted: false,
        organizationId: 'org-1',
        source: PerformanceSource.API,
      }),
    });
  });

  it('reads no YouTube metrics in a run an outside caller started', async () => {
    const stored = [{ platform: 'YOUTUBE' }, { platform: 'TIKTOK' }];
    const platformsRead = async (isYoutubeExcluded?: boolean) => {
      analyticsFindMany.mockClear();
      await service.discoverItems({
        isYoutubeExcluded,
        organizationId: 'org-1',
      });
      const [{ where }] = analyticsFindMany.mock.calls[0];
      return rowsMatchingPlatformWhere(stored, where).map(
        (row) => row.platform,
      );
    };
    await expect(platformsRead(true)).resolves.toEqual(['TIKTOK']);
    await expect(platformsRead()).resolves.toEqual(['YOUTUBE', 'TIKTOK']);
  });

  it.each(OUTSIDE_CALLERS)(
    'dates the last sync without YouTube for %s',
    async (_caller, origin) => {
      await runWithActionOrigin(origin, () => service.getLastSyncDate('org-1'));
      const [{ where }] = performanceFindFirst.mock.calls[0];
      expect(
        rowsMatchingPlatformWhere(
          [
            { platform: 'YOUTUBE' },
            { platform: 'youtube' },
            { platform: 'TIKTOK' },
            { platform: null },
          ],
          where,
        ),
      ).toEqual([{ platform: 'TIKTOK' }, { platform: null }]);
    },
  );
});

describe('AnalyticsSyncService with waiting records', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const day = (index: number) => new Date(NOW.getTime() + index * DAY);
  const createWorld = () => {
    const tables = createInMemoryTables({
      relations: {
        postAnalytics: { post: { from: 'postId', table: 'post', to: 'id' } },
      },
    });
    const service = new AnalyticsSyncService(
      createInMemoryPrisma(tables) as ServerPrisma,
      {} as ServerBrandMemorySync,
      createMockLogger(),
    );
    let recorded = 0;
    /** One analytics record on a post of its own. */
    const record = (row: {
      brandId?: string;
      date: Date;
      isPostDeleted?: boolean;
      platform?: string;
    }) => {
      recorded += 1;
      const id = String(recorded).padStart(5, '0');
      const { brandId = 'brand-a', date, isPostDeleted, platform } = row;
      tables.insert('post', {
        brandId,
        id: `post-${id}`,
        isDeleted: isPostDeleted ?? false,
        organizationId: 'org-1',
      });
      tables.insert('postAnalytics', {
        brandId,
        date,
        id,
        organizationId: 'org-1',
        platform: platform ?? 'INSTAGRAM',
        postId: `post-${id}`,
      });
      return id;
    };
    /** Reads and saves every page of a sync; returns the ids of each page. */
    const sync = async (options: Partial<AnalyticsSyncOptions> = {}) => {
      const pages: string[][] = [];
      let after: AnalyticsSyncOptions['after'];
      do {
        const { items, next } = await service.discoverItems({
          organizationId: 'org-1',
          ...options,
          after,
        });
        for (const item of items) await service.persistItem('org-1', item);
        pages.push(items.map((item) => item.sourceAnalyticsId));
        after = next;
      } while (after);
      return pages;
    };
    return { record, service, sync, tables };
  };

  it.each([
    [500, [500]],
    [501, [500, 1]],
    [1201, [500, 500, 201]],
  ])('reads %i waiting records in bounded pages', async (count, sizes) => {
    const { record, sync, tables } = createWorld();
    const ids = Array.from({ length: count }, (_, index) =>
      record({ date: day(Math.floor(index / 7)) }),
    );

    const pages = await sync();

    expect(pages.map((page) => page.length)).toEqual(sizes);
    expect(pages.flat()).toEqual(ids);
    expect(tables.table('contentPerformance')).toHaveLength(count);
  });

  it('gets past more records on one date than a page holds', async () => {
    const { record, sync } = createWorld();
    const ids = Array.from({ length: 1001 }, () => record({ date: day(0) }));
    ids.push(record({ date: day(1) }));

    expect((await sync()).flat()).toEqual(ids);
  });

  it('continues after the last saved record when a run stops between pages', async () => {
    const { record, service, sync } = createWorld();
    for (let index = 0; index < 700; index += 1) record({ date: day(index) });
    const { items } = await service.discoverItems({ organizationId: 'org-1' });
    for (const item of items) await service.persistItem('org-1', item);

    // The last saved date is read again: its numbers may have changed.
    expect((await sync()).flat()).toHaveLength(201);
  });

  it('leaves the records of a deleted post out instead of stopping', async () => {
    const { record, sync } = createWorld();
    record({ date: day(0), isPostDeleted: true });
    const kept = record({ date: day(1) });

    await expect(sync()).resolves.toEqual([[kept]]);
  });

  it('keeps the unread records of other brands after a sync of one brand', async () => {
    const { record, sync } = createWorld();
    record({ brandId: 'brand-a', date: day(0) });
    record({ brandId: 'brand-b', date: day(0) });
    await sync();
    const waiting = record({ brandId: 'brand-b', date: day(1) });
    const latest = record({ brandId: 'brand-a', date: day(5) });

    await expect(sync({ brandId: 'brand-a' })).resolves.toEqual([
      expect.not.arrayContaining([waiting]),
    ]);

    const read = (await sync()).flat();
    expect(read).toContain(waiting);
    expect(read).toContain(latest);
    expect(read).toHaveLength(3);
  });

  it('resumes YouTube where it stopped after a run without it', async () => {
    const { record, sync } = createWorld();
    const video = record({ date: day(0), platform: 'YOUTUBE' });
    const other = record({ date: day(4) });

    await expect(sync({ isYoutubeExcluded: true })).resolves.toEqual([[other]]);
    await expect(sync()).resolves.toEqual([[video, other]]);
  });

  it('reads again from an earlier date, and never skips to a later one', async () => {
    const { record, sync } = createWorld();
    record({ date: day(0) });
    const second = record({ date: day(1) });
    const third = record({ date: day(2) });
    await sync();
    const waiting = record({ date: day(3) });

    await expect(sync({ since: day(1) })).resolves.toEqual([
      [second, third, waiting],
    ]);
    const fifth = record({ date: day(9) });
    await expect(sync({ since: day(8) })).resolves.toEqual([[waiting, fifth]]);
  });
});
