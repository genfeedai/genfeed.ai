import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { rowsMatchingPlatformWhere } from '@api/action-origin/youtube-rows.testing';
import { AccountAnalyticsService } from '@api/endpoints/analytics/account-analytics.service';
import { AnalyticsMetric } from '@genfeedai/contracts';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

function sqlText(query: unknown): string {
  if (query && typeof query === 'object') {
    const record = query as {
      sql?: unknown;
      strings?: unknown;
      text?: unknown;
    };
    if (typeof record.sql === 'string') {
      return record.sql;
    }
    if (typeof record.text === 'string') {
      return record.text;
    }
    if (Array.isArray(record.strings)) {
      return record.strings.map(String).join(' ');
    }
  }
  return String(query);
}

function credential(index: number) {
  return {
    brand: { label: 'Brand' },
    brandId: 'brand-1',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    externalAvatar: null,
    externalHandle: `acct${index}`,
    externalId: `ext-${index}`,
    externalName: `Account ${index}`,
    id: `cred-${index}`,
    isConnected: true,
    label: `Account ${index}`,
    platform: 'INSTAGRAM',
  };
}

describe('AccountAnalyticsService', () => {
  const prisma = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    accountAnalyticsSnapshot: { findFirst: vi.fn() },
    brand: { findFirst: vi.fn().mockResolvedValue({ id: 'brand-1' }) },
    credential: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    organizationSetting: {
      create: vi.fn(),
      findFirst: vi.fn().mockResolvedValue(null),
      update: vi.fn(),
    },
    post: {
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
  };

  let service: AccountAnalyticsService;

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.post.groupBy.mockResolvedValue([]);
    service = new AccountAnalyticsService(prisma as never);
  });

  it('returns an empty fleet list for an organization with no credentials', async () => {
    const result = await service.listAccounts('org-1', {
      metric: AnalyticsMetric.VIEWS,
      page: 1,
      limit: 50,
    });

    expect(result.accounts).toEqual([]);
    expect(result).toMatchObject({ audienceTotal: null });
    expect(result.unattributedPostCount).toBe(0);
    expect(prisma.credential.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'org-1',
          isDeleted: false,
        }),
      }),
    );
  });

  it('only includes disconnected accounts when explicitly requested', async () => {
    await service.listAccounts('org-1', { status: 'disconnected' });

    expect(prisma.credential.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isConnected: false }),
      }),
    );
  });

  it('lists only the selected brand accounts when a brand is given', async () => {
    await service.listAccounts('org-1', { brandId: 'brand-1' });

    expect(prisma.credential.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          brandId: 'brand-1',
          organizationId: 'org-1',
        }),
      }),
    );
  });

  it('lists accounts of every brand when no brand is given', async () => {
    await service.listAccounts('org-1', {});

    const [{ where }] = prisma.credential.findMany.mock.calls[0] as [
      { where: Record<string, unknown> },
    ];
    expect(where).not.toHaveProperty('brandId');
    expect(where.organizationId).toBe('org-1');
  });

  it('keeps disconnected account history reachable on drill-down', async () => {
    await service.getAccount('org-1', 'cred-1', { status: 'all' });

    expect(prisma.credential.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'org-1',
          isDeleted: false,
        }),
      }),
    );
  });

  it('deduplicates imported destination counts while retaining lifetime account age', async () => {
    prisma.credential.findMany.mockResolvedValue([credential(1)]);
    prisma.post.groupBy
      .mockResolvedValueOnce([
        {
          credentialId: 'cred-1',
          externalId: 'provider-post',
          platform: 'twitter',
          _count: { _all: 2 },
        },
      ])
      .mockResolvedValueOnce([
        {
          credentialId: 'cred-1',
          _min: { publishedAt: new Date('2025-01-01') },
        },
      ]);
    const result = await service.listAccounts('org-1', {
      startDate: '2026-01-01',
      endDate: '2026-01-07',
    });
    expect(result.accounts[0]).toMatchObject({
      publishedPosts: 1,
      identity: { firstPublishedAt: '2025-01-01T00:00:00.000Z' },
    });
    expect(
      result.accounts[0]?.metrics.find(
        (metric) => metric.metric === AnalyticsMetric.POSTS,
      )?.change,
    ).toBe(1);
  });

  it('totals followers and subscribers before paging for a member limited to one brand', async () => {
    prisma.credential.findMany.mockResolvedValueOnce([
      credential(1),
      credential(2),
      credential(3),
    ]);
    prisma.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          date: new Date(),
          credentialId: 'cred-1',
          followers: 50,
          subscribers: 50,
        },
        {
          date: new Date(),
          credentialId: 'cred-2',
          followers: null,
          subscribers: 15,
        },
        { credentialId: 'other-brand', followers: 999, subscribers: null },
      ]);
    const result = await runWithBrandLimit(['brand-1'], () =>
      service.listAccounts('org-1', { limit: 1, page: 2, brandId: 'brand-1' }),
    );
    expect(result.accounts).toHaveLength(1);
    expect(result).toMatchObject({ audienceTotal: 65, total: 3 });
    expect(prisma.credential.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          brandId: 'brand-1',
          organizationId: 'org-1',
        }),
      }),
    );
  });
  it('lists fifty accounts in one page', async () => {
    prisma.credential.findMany.mockResolvedValue(
      Array.from({ length: 50 }, (_, index) => credential(index)),
    );

    const result = await service.listAccounts('org-1', {
      limit: 50,
      page: 1,
    });

    expect(result.accounts).toHaveLength(50);
    expect(result.total).toBe(50);
    expect(result.accounts[0]?.identity.credentialId).toBe('cred-0');
  });

  it('returns period series and exact-credential top posts on drill-down', async () => {
    prisma.credential.findMany.mockResolvedValue([credential(1)]);
    prisma.$queryRaw.mockImplementation(async (query: unknown) => {
      const text = sqlText(query);
      if (text.includes('TO_CHAR')) {
        return [
          {
            comments: 1,
            day: '2026-09-01',
            likes: 4,
            saves: 0,
            shares: 0,
            views: 40,
          },
        ];
      }
      if (text.includes('AS post_id')) {
        return [
          {
            comments: 2,
            description: 'Exact credential post',
            engagement_rate: 5,
            likes: 8,
            platform: 'instagram',
            post_id: 'post-1',
            publish_date: new Date('2026-09-01T00:00:00.000Z'),
            shares: 1,
            title: 'Winner',
            url: 'https://example.com/p/1',
            views: 90,
          },
        ];
      }
      return [];
    });

    const result = await service.getAccount('org-1', 'cred-1', {});

    expect(result?.identity.credentialId).toBe('cred-1');
    expect(result?.series).toEqual([
      expect.objectContaining({
        date: '2026-09-01',
      }),
    ]);
    expect(result?.topPosts).toEqual([
      expect.objectContaining({
        postId: 'post-1',
        title: 'Winner',
        views: 90,
      }),
    ]);
  });

  it('ranks higher period views first by default', async () => {
    prisma.credential.findMany.mockResolvedValue([
      credential(1),
      credential(2),
    ]);
    prisma.$queryRaw.mockImplementation(async (query: unknown) => {
      const text = sqlText(query);
      if (text.includes('COUNT(DISTINCT')) {
        return [
          {
            comments: 0,
            credentialId: 'cred-1',
            likes: 0,
            posts: 1,
            prevComments: 0,
            prevLikes: 0,
            prevSaves: 0,
            prevShares: 0,
            prevViews: 0,
            saves: 0,
            shares: 0,
            views: 10,
          },
          {
            comments: 0,
            credentialId: 'cred-2',
            likes: 0,
            posts: 1,
            prevComments: 0,
            prevLikes: 0,
            prevSaves: 0,
            prevShares: 0,
            prevViews: 0,
            saves: 0,
            shares: 0,
            views: 100,
          },
        ];
      }
      return [];
    });

    const result = await service.listAccounts('org-1', {
      metric: AnalyticsMetric.VIEWS,
    });

    expect(
      result.accounts.map((account) => account.identity.credentialId),
    ).toEqual(['cred-2', 'cred-1']);
  });

  it('evaluates the policy metric independently of the selected sort metric', async () => {
    prisma.post.groupBy.mockResolvedValue([
      {
        credentialId: 'cred-1',
        _count: { _all: 3 },
        _min: { publishedAt: new Date('2026-01-01') },
      },
    ]);
    prisma.credential.findMany.mockResolvedValue([credential(1)]);
    vi.spyOn(service, 'getPolicy').mockResolvedValue({
      healthyMin: 100,
      isEnabled: true,
      metric: AnalyticsMetric.POSTS,
      minPublishedPosts: 1,
      version: 1,
      watchMin: 20,
      windowWeeks: 1,
    });
    prisma.$queryRaw.mockImplementation(async (query: unknown) =>
      sqlText(query).includes('COUNT(DISTINCT')
        ? [{ credentialId: 'cred-1', posts: 3, views: 5000, prevViews: 0 }]
        : [],
    );
    for (const metric of [AnalyticsMetric.VIEWS, AnalyticsMetric.LIKES]) {
      const result = await service.listAccounts('org-1', { metric });
      expect(result.accounts[0]?.evaluation?.evidence).toMatchObject({
        metric: AnalyticsMetric.POSTS,
        metricValue: 3,
      });
    }
  });

  it('reports partial analytics coverage against all published posts', async () => {
    prisma.credential.findMany.mockResolvedValue([credential(1)]);
    prisma.post.groupBy.mockResolvedValue([
      {
        _count: { _all: 4 },
        _min: { publishedAt: new Date('2026-08-01T00:00:00.000Z') },
        credentialId: 'cred-1',
      },
    ]);
    prisma.$queryRaw.mockImplementation(async (query: unknown) => {
      if (!sqlText(query).includes('COUNT(DISTINCT')) {
        return [];
      }
      return [
        {
          comments: 0,
          credentialId: 'cred-1',
          likes: 0,
          posts: 1,
          prevComments: 0,
          prevLikes: 0,
          prevSaves: 0,
          prevShares: 0,
          prevViews: 0,
          saves: 0,
          shares: 0,
          views: 10,
        },
      ];
    });

    const result = await service.listAccounts('org-1', {});

    expect(result.accounts[0]).toMatchObject({
      coverage: 0.25,
      publishedPosts: 4,
    });
  });

  it('creates an organization setting when saving a fleet policy for the first time', async () => {
    await service.savePolicy('org-1', {
      healthyMin: 1000,
      isEnabled: true,
      metric: AnalyticsMetric.VIEWS,
      minPublishedPosts: 8,
      version: 1,
      watchMin: 400,
      windowWeeks: 4,
    });

    expect(prisma.organizationSetting.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organizationId: 'org-1',
        }),
      }),
    );
  });

  it('preserves lifetime end-of-period values separately from period deltas and excludes deleted analytics rows', async () => {
    prisma.credential.findMany.mockResolvedValue([credential(1)]);
    const queries: string[] = [];
    let snapshotCall = 0;
    prisma.$queryRaw.mockImplementation(async (query: unknown) => {
      const text = sqlText(query);
      queries.push(text);
      if (text.includes('COUNT(DISTINCT')) {
        return [
          {
            comments: 5,
            credentialId: 'cred-1',
            likes: 50,
            posts: 4,
            prevComments: 2,
            prevLikes: 20,
            prevSaves: 0,
            prevShares: 0,
            prevViews: 1000,
            saves: 0,
            shares: 0,
            views: 1500,
          },
        ];
      }
      snapshotCall += 1;
      if (snapshotCall === 1) {
        return [
          {
            credentialId: 'cred-1',
            date: new Date('2026-08-01T00:00:00.000Z'),
            followers: 400,
            subscribers: null,
          },
        ];
      }
      return [
        {
          credentialId: 'cred-1',
          date: new Date('2026-08-31T00:00:00.000Z'),
          followers: 475,
          subscribers: null,
        },
      ];
    });

    const result = await service.listAccounts('org-1', {});
    const account = result.accounts[0];
    const views = account?.metrics.find(
      (item) => item.metric === AnalyticsMetric.VIEWS,
    );
    const followers = account?.metrics.find(
      (item) => item.metric === AnalyticsMetric.FOLLOWERS,
    );

    expect(views).toMatchObject({ change: 500, lifetime: 1500 });
    expect(followers).toMatchObject({ change: 75, lifetime: 475 });
    expect(queries[0]).toContain('WHERE "isDeleted" = false');
    expect(queries[0]).toContain(
      `WHEN "metricAvailability"->>'views' = 'unavailable' THEN NULL`,
    );
  });

  describe('YouTube is available only in the Genfeed app', () => {
    const credentials = [
      { ...credential(1), platform: 'YOUTUBE' },
      { ...credential(2), platform: 'INSTAGRAM' },
    ];

    beforeEach(() => {
      prisma.credential.findMany.mockImplementation(
        ({
          where,
        }: {
          where: Parameters<typeof rowsMatchingPlatformWhere>[1];
        }) => Promise.resolve(rowsMatchingPlatformWhere(credentials, where)),
      );
    });

    it.each(OUTSIDE_CALLERS)(
      'lists no YouTube account for %s',
      async (_caller, context) => {
        const result = await runWithActionOrigin(context, () =>
          service.listAccounts('org-1', {}),
        );

        expect(result.accounts.map((a) => a.identity.credentialId)).toEqual([
          'cred-2',
        ]);
      },
    );

    it.each(IN_APP_CALLERS)(
      'lists the YouTube account for %s',
      async (_caller, context) => {
        const result = await runWithActionOrigin(context, () =>
          service.listAccounts('org-1', {}),
        );

        expect(result.accounts.map((a) => a.identity.credentialId)).toEqual([
          'cred-1',
          'cred-2',
        ]);
      },
    );

    it('lists the YouTube account with no caller context', async () => {
      const result = await service.listAccounts('org-1', {});

      expect(result.accounts).toHaveLength(2);
    });

    it.each(OUTSIDE_CALLERS)(
      'refuses an explicit YouTube account filter for %s',
      async (_caller, context) => {
        await expect(
          runWithActionOrigin(context, () =>
            service.listAccounts('org-1', { platform: 'youtube' as never }),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'refuses the drill-down of a YouTube account for %s',
      async (_caller, context) => {
        prisma.credential.findFirst.mockResolvedValue({ platform: 'YOUTUBE' });

        await expect(
          runWithActionOrigin(context, () =>
            service.getAccount('org-1', 'cred-1', {}),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'still opens an Instagram account for %s',
      async (_caller, context) => {
        prisma.credential.findFirst.mockResolvedValue({
          platform: 'INSTAGRAM',
        });

        const account = await runWithActionOrigin(context, () =>
          service.getAccount('org-1', 'cred-2', {}),
        );

        expect(account?.identity.credentialId).toBe('cred-2');
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'counts unattributed posts without YouTube but keeps posts with no platform for %s',
      async (_caller, context) => {
        await runWithActionOrigin(context, () =>
          service.listAccounts('org-1', {}),
        );

        const [{ where }] = prisma.post.count.mock.calls[0] as [
          { where: Parameters<typeof rowsMatchingPlatformWhere>[1] },
        ];
        const posts = [
          { platform: 'youtube' },
          { platform: 'twitter' },
          { platform: null },
        ];
        expect(rowsMatchingPlatformWhere(posts, where)).toEqual([
          { platform: 'twitter' },
          { platform: null },
        ]);
      },
    );
  });
});
