vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { rowsMatchingPlatformWhere } from '@api/action-origin/youtube-rows.testing';
import type { CreateContentPerformanceDto } from '@api/collections/content-performance/dto/create-content-performance.dto';
import type { ImportCsvDto } from '@api/collections/content-performance/dto/import-csv.dto';
import type { ImportManualDto } from '@api/collections/content-performance/dto/import-manual.dto';
import type { ManualInputDto } from '@api/collections/content-performance/dto/manual-input.dto';
import { PerformanceSource } from '@api/collections/content-performance/schemas/content-performance.schema';
import { ContentPerformanceService } from '@api/collections/content-performance/services/content-performance.service';
import {
  CredentialPlatform,
  YOUTUBE_APP_ONLY_MESSAGE,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

describe('ContentPerformanceService persistence boundary', () => {
  const create = vi.fn();
  const findMany = vi.fn();
  const brandFindFirst = vi.fn();
  let service: ContentPerformanceService;

  beforeEach(() => {
    vi.clearAllMocks();

    create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        createdAt: new Date('2026-08-05T10:00:00.000Z'),
        id: 'performance-1',
        isDeleted: false,
        updatedAt: new Date('2026-08-05T10:00:00.000Z'),
        ...data,
      }),
    );
    brandFindFirst.mockResolvedValue({ id: 'brand-1' });

    service = new ContentPerformanceService(
      asPrismaService({
        brand: { findFirst: brandFindFirst },
        contentPerformance: { create, findMany },
        post: { findMany: vi.fn(), findFirst: vi.fn() },
      }),
      createMockLogger(),
    );
  });

  it('persists canonical scalar and domain fields', async () => {
    const result = await service.createPerformance(
      {
        brandId: 'brand-1',
        clicks: 4,
        comments: 3,
        contentType: 'post',
        externalPostId: 'provider-post-1',
        hookUsed: 'Lead with proof',
        measuredAt: '2026-08-05T09:00:00.000Z',
        platform: 'instagram',
        postId: 'post-1',
        promptUsed: 'Write a proof-led launch post',
        views: 100,
      } as unknown as CreateContentPerformanceDto,
      'organization-1',
      'user-1',
    );

    const persisted = create.mock.calls[0]?.[0]?.data as Record<
      string,
      unknown
    >;
    expect(persisted).toMatchObject({
      brandId: 'brand-1',
      comments: 3,
      contentType: 'post',
      data: {
        clicks: 4,
        hookUsed: 'Lead with proof',
        promptUsed: 'Write a proof-led launch post',
      },
      externalPostId: 'provider-post-1',
      organizationId: 'organization-1',
      platform: 'instagram',
      postId: 'post-1',
      userId: 'user-1',
      views: 100,
    });
    expect(result).toMatchObject({
      brandId: 'brand-1',
      clicks: 4,
      externalPostId: 'provider-post-1',
      organizationId: 'organization-1',
      postId: 'post-1',
      userId: 'user-1',
    });
  });

  it.each([
    ['youtube', { engagementRate: null, performanceScore: null }],
    ['tiktok', { engagementRate: 5, performanceScore: 70 }],
  ])(
    'stores and returns the calculated metrics %s allows',
    async (platform, metrics) => {
      const result = await service.createPerformance(
        {
          brandId: 'brand-1',
          contentType: 'video',
          engagementRate: 5,
          measuredAt: '2026-08-05T09:00:00.000Z',
          performanceScore: 70,
          platform,
          views: 100,
        } as unknown as CreateContentPerformanceDto,
        'organization-1',
        'user-1',
      );

      expect(create.mock.calls[0]?.[0]?.data).toMatchObject({
        ...metrics,
        views: 100,
      });
      expect(result).toMatchObject({ ...metrics, views: 100 });
    },
  );

  it('applies the same canonical persistence mapping to bulk manual entries', async () => {
    await service.bulkManualImport(
      {
        brandId: 'brand-1',
        entries: [
          {
            clicks: 2,
            contentType: 'video',
            externalPostId: 'provider-video-1',
            measuredAt: '2026-08-05T09:00:00.000Z',
            platform: 'youtube',
            postId: 'post-1',
            views: 50,
          },
        ],
      } as unknown as ManualInputDto,
      'organization-1',
      'user-1',
    );

    const persisted = create.mock.calls[0]?.[0]?.data as Record<
      string,
      unknown
    >;
    expect(persisted).toMatchObject({
      brandId: 'brand-1',
      contentType: 'video',
      data: { clicks: 2 },
      externalPostId: 'provider-video-1',
      organizationId: 'organization-1',
      platform: 'youtube',
      postId: 'post-1',
      source: PerformanceSource.MANUAL,
      userId: 'user-1',
      views: 50,
    });
  });

  it('returns canonical scalar identity and generationId from reads', async () => {
    findMany.mockResolvedValue([
      {
        brandId: 'brand-1',
        comments: 2,
        data: {
          clicks: 5,
        },
        engagementRate: 10,
        generationId: 'generation-1',
        id: 'performance-1',
        organizationId: 'organization-1',
        performanceScore: 80,
        userId: 'user-1',
        views: 20,
      },
    ]);

    const records = await service.queryPerformance({}, 'organization-1');
    const aggregate = await service.aggregateByGenerationId(
      'organization-1',
      'generation-1',
    );

    expect(records[0]).toMatchObject({
      brandId: 'brand-1',
      clicks: 5,
      organizationId: 'organization-1',
      userId: 'user-1',
    });
    expect(aggregate).toMatchObject({
      generationId: 'generation-1',
      totalClicks: 5,
    });
  });
});

describe('ContentPerformanceService YouTube is available only in the Genfeed app', () => {
  const stored = [
    { id: 'yt', platform: 'youtube', views: 900, performanceScore: 9 },
    { id: 'yt-synced', platform: 'YOUTUBE', views: 800, performanceScore: 8 },
    { id: 'ig', platform: 'instagram', views: 100, performanceScore: 5 },
    { id: 'none', platform: null, views: 10, performanceScore: 1 },
  ];
  const create = vi.fn();
  let service: ContentPerformanceService;

  beforeEach(() => {
    create.mockReset();
    create.mockImplementation(({ data }) =>
      Promise.resolve({ id: 'created', ...data }),
    );
    const findMany = vi
      .fn()
      .mockImplementation(({ where }) =>
        Promise.resolve(rowsMatchingPlatformWhere(stored, where)),
      );
    service = new ContentPerformanceService(
      asPrismaService({
        contentPerformance: { create, findMany },
        post: {
          findFirst: vi
            .fn()
            .mockResolvedValue({ id: 'post-1', platform: 'youtube' }),
          findMany: vi.fn().mockResolvedValue([]),
        },
      }),
      createMockLogger(),
    );
  });

  const metrics = (platform: string) => ({
    externalPostId: `${platform}-1`,
    measuredAt: '2026-08-05T10:00:00.000Z',
    platform,
    views: 1,
  });

  it.each(OUTSIDE_CALLERS)(
    'refuses to record YouTube metrics for %s',
    async (_caller, context) => {
      await runWithActionOrigin(context, async () => {
        const attempts = [
          () =>
            service.createPerformance(
              metrics('youtube') as CreateContentPerformanceDto,
              'organization-1',
              'user-1',
            ),
          () =>
            service.bulkManualImport(
              { entries: [metrics('youtube')] } as ManualInputDto,
              'organization-1',
              'user-1',
            ),
          () =>
            service.importManual(
              { ...metrics('instagram'), postId: 'post-1' } as ImportManualDto,
              'organization-1',
              'user-1',
            ),
        ];
        for (const attempt of attempts) {
          await expect(attempt()).rejects.toBeInstanceOf(
            YoutubeAppOnlyException,
          );
        }
      });
      expect(create).not.toHaveBeenCalled();
    },
  );

  it.each(OUTSIDE_CALLERS)(
    'imports the other rows of a mixed CSV for %s and reports the YouTube one',
    async (_caller, context) => {
      const result = await runWithActionOrigin(context, () =>
        service.importCsv(
          {
            entries: [metrics('youtube'), metrics('instagram')],
          } as ImportCsvDto,
          'organization-1',
          'user-1',
        ),
      );
      expect(result.imported).toBe(1);
      expect(result.errors).toEqual([
        { index: 0, message: YOUTUBE_APP_ONLY_MESSAGE },
      ]);
    },
  );

  const ids = (rows: Array<{ id?: unknown }>) => rows.map((row) => row.id);

  it.each(OUTSIDE_CALLERS)(
    'leaves YouTube rows out for %s and keeps the rest',
    async (_caller, context) => {
      await runWithActionOrigin(context, async () => {
        expect(
          ids(await service.queryPerformance({}, 'organization-1')),
        ).toEqual(['ig', 'none']);
        expect(ids(await service.getTopPerformers('organization-1'))).toEqual([
          'ig',
          'none',
        ]);
      });
    },
  );

  it.each(OUTSIDE_CALLERS)(
    'refuses an explicit YouTube filter for %s',
    async (_caller, context) => {
      await expect(
        runWithActionOrigin(context, () =>
          service.queryPerformance(
            { platform: CredentialPlatform.YOUTUBE },
            'organization-1',
          ),
        ),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
    },
  );

  it.each(IN_APP_CALLERS)(
    'still returns YouTube rows for %s',
    async (_caller, context) => {
      const rows = await runWithActionOrigin(context, () =>
        service.queryPerformance({}, 'organization-1'),
      );
      expect(ids(rows)).toEqual(['yt', 'yt-synced', 'ig', 'none']);
    },
  );

  it('still returns YouTube rows when no caller is recorded', async () => {
    const rows = await service.queryPerformance({}, 'organization-1');
    expect(ids(rows)).toEqual(['yt', 'yt-synced', 'ig', 'none']);
  });
});
