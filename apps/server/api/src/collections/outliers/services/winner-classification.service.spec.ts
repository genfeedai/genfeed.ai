import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import type { OutlierConfigurationService } from '@api/collections/outliers/services/outlier-configuration.service';
import { WinnerClassificationService } from '@api/collections/outliers/services/winner-classification.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const NOW = new Date('2026-10-10T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const CONFIG = {
  breakoutThreshold: 10,
  maturityHoursByPlatform: {},
  minimumSampleSize: 5,
  outlierThreshold: 3,
  windowSize: 20,
};

interface RowOverrides {
  credentialId?: string | null;
  date?: Date;
  engagementRate?: number;
  metricAvailability?: Record<string, string> | null;
  platform?: string;
  totalComments?: number;
  totalLikes?: number;
  totalViews?: number;
}

function row(postId: string, daysAgo: number, overrides: RowOverrides = {}) {
  return {
    credentialId: 'credential-a',
    engagementRate: 2,
    isPinned: false,
    isPromoted: false,
    metricAvailability: { views: 'observed' },
    platform: 'INSTAGRAM',
    post: {
      brand: { label: 'Brand A' },
      brandId: 'brand-a',
      category: 'VIDEO',
      credentialId: 'credential-a',
      description: `${postId} description`,
      id: postId,
      isDeleted: false,
      label: postId,
      publicationDate: null,
      publishedAt: new Date(NOW.getTime() - daysAgo * DAY),
    },
    totalComments: 10,
    totalLikes: 100,
    totalViews: 1000,
    ...overrides,
  };
}

function history(count = 8) {
  return Array.from({ length: count }, (_, i) => row(`history-${i}`, i + 10));
}

function link(postId: string, category: string, ingredientId: string) {
  return {
    ingredient: { category, cdnUrl: `https://cdn.test/${ingredientId}` },
    ingredientId,
    postId,
  };
}

function createService(
  rows: unknown[],
  latestIds = [{ id: 'latest-1' }],
  links: ReturnType<typeof link>[] = [],
) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const queryRaw = vi.fn().mockResolvedValue(latestIds);
  const resolve = vi.fn().mockResolvedValue(CONFIG);
  const service = new WinnerClassificationService(
    asPrismaService({
      $queryRaw: queryRaw,
      postAnalytics: { findMany },
      postIngredient: {
        findMany: async ({
          where,
        }: {
          where: { organizationId: string; postId: { in: string[] } };
        }) =>
          where.organizationId === 'org-a'
            ? links.filter(({ postId }) => where.postId.in.includes(postId))
            : [],
      },
    }),
    { resolve } as unknown as OutlierConfigurationService,
  );
  return { findMany, queryRaw, resolve, service };
}

describe('WinnerClassificationService (#5502)', () => {
  it('scopes the analytics read to the organization and brand', async () => {
    const { findMany, resolve, service } = createService([]);

    await service.findWinners(
      { brandId: 'brand-a', organizationId: 'org-a', platform: 'instagram' },
      NOW,
    );

    expect(resolve).toHaveBeenCalledWith('org-a');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          brandId: 'brand-a',
          id: { in: ['latest-1'] },
          isDeleted: false,
          organizationId: 'org-a',
          platform: 'INSTAGRAM',
        }),
      }),
    );
  });

  it('selects the latest row per post in SQL before applying the cap', async () => {
    const { queryRaw, service } = createService([]);

    await service.findWinners(
      { brandId: 'brand-a', organizationId: 'org-a', platform: 'instagram' },
      NOW,
    );

    const [sql] = queryRaw.mock.calls[0];
    expect(sql.sql).toContain('DISTINCT ON (pa."postId", pa.platform)');
    expect(sql.sql).toMatch(/\) latest\s+ORDER BY latest\.date DESC/);
    expect(sql.values).toEqual([
      'org-a',
      'org-a',
      'brand-a',
      'brand-a',
      'INSTAGRAM',
      5000,
    ]);
  });

  it('returns nothing for an unknown platform instead of every platform', async () => {
    const { findMany, queryRaw, service } = createService([]);

    await expect(
      service.findWinners(
        { organizationId: 'org-a', platform: 'not-a-platform' },
        NOW,
      ),
    ).resolves.toEqual([]);
    expect(queryRaw).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
  });

  it('skips the row read when no post has analytics', async () => {
    const { findMany, service } = createService([], []);

    await expect(
      service.findWinners({ organizationId: 'org-a' }, NOW),
    ).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('reads every brand in the organization when no brand is named', async () => {
    const { findMany, service } = createService([]);

    await service.findWinners({ organizationId: 'org-a' }, NOW);

    const { where } = findMany.mock.calls[0][0];
    expect(where).toMatchObject({ isDeleted: false, organizationId: 'org-a' });
    expect(where).not.toHaveProperty('brandId');
  });

  it('returns a post that beats its baseline on any signal, with evidence', async () => {
    const { service } = createService([
      row('winner', 3, { totalComments: 60 }),
      ...history(),
    ]);

    const winners = await service.findWinners(
      { brandId: 'brand-a', organizationId: 'org-a' },
      NOW,
    );

    expect(winners).toHaveLength(1);
    expect(winners[0]).toMatchObject({
      brandId: 'brand-a',
      brandName: 'Brand A',
      contentType: 'video',
      platform: 'instagram',
      postId: 'winner',
      totalComments: 60,
    });
    expect(winners[0].evidence).toEqual([
      expect.objectContaining({
        baseline: 10,
        ratio: 6,
        signal: 'comments',
        tier: 'outlier',
        value: 60,
      }),
    ]);
  });

  it('reads only the latest analytics row per post and platform', async () => {
    const { service } = createService([
      row('winner', 3, { date: NOW }),
      row('winner', 3, {
        date: new Date(NOW.getTime() - DAY),
        totalLikes: 900,
      }),
      ...history(),
    ]);

    const winners = await service.findWinners(
      { brandId: 'brand-a', organizationId: 'org-a' },
      NOW,
    );

    expect(winners).toEqual([]);
  });

  it('never qualifies on views that were not observed', async () => {
    const { service } = createService([
      row('estimated', 3, {
        engagementRate: 20,
        metricAvailability: { views: 'estimated' },
        totalViews: 50_000,
      }),
      ...history(),
    ]);

    const winners = await service.findWinners(
      { brandId: 'brand-a', organizationId: 'org-a' },
      NOW,
    );

    expect(winners).toEqual([]);
  });

  it('labels nothing without enough mature history', async () => {
    const { service } = createService([
      row('lonely', 3, { totalViews: 90_000 }),
      ...history(3),
    ]);

    const winners = await service.findWinners(
      { brandId: 'brand-a', organizationId: 'org-a' },
      NOW,
    );

    expect(winners).toEqual([]);
  });

  it('compares each account only against its own baseline', async () => {
    const { service } = createService([
      row('other-account', 3, {
        credentialId: 'credential-b',
        totalViews: 9000,
      }),
      ...history(),
    ]);

    const winners = await service.findWinners(
      { brandId: 'brand-a', organizationId: 'org-a' },
      NOW,
    );

    expect(winners).toEqual([]);
  });

  it('names the first media of a winner and narrows by its format before the limit', async () => {
    const { service } = createService(
      [
        row('clip', 3, { totalViews: 12_000 }),
        row('photo', 4, { totalViews: 5000 }),
        row('words', 5, { totalViews: 4000 }),
        ...history(),
      ],
      undefined,
      [
        link('clip', 'VIDEO', 'video-1'),
        link('photo', 'IMAGE', 'image-1'),
        link('photo', 'IMAGE', 'image-2'),
      ],
    );
    const query = { brandId: 'brand-a', organizationId: 'org-a' };

    const all = await service.findWinners(query, NOW);
    expect(all.map(({ media, postId }) => [postId, media])).toEqual([
      [
        'clip',
        {
          ingredientId: 'video-1',
          ingredientUrl: 'https://cdn.test/video-1',
          isVideo: true,
          thumbnailUrl: null,
        },
      ],
      [
        'photo',
        {
          ingredientId: 'image-1',
          ingredientUrl: 'https://cdn.test/image-1',
          isVideo: false,
          thumbnailUrl: 'https://cdn.test/image-1',
        },
      ],
      ['words', undefined],
    ]);

    const images = await service.findWinners(
      { ...query, format: 'image', limit: 1 },
      NOW,
    );
    expect(images.map(({ postId }) => postId)).toEqual(['photo']);
  });

  it('keeps winners published inside the requested window, best ratio first', async () => {
    const { service } = createService([
      row('recent', 3, { totalViews: 4000 }),
      row('strongest', 4, { totalViews: 12_000 }),
      row('old', 9, { totalViews: 20_000 }),
      ...history(),
    ]);

    const winners = await service.findWinners(
      {
        brandId: 'brand-a',
        organizationId: 'org-a',
        publishedFrom: new Date(NOW.getTime() - 7 * DAY),
        publishedTo: NOW,
      },
      NOW,
    );

    expect(winners.map((winner) => winner.postId)).toEqual([
      'strongest',
      'recent',
    ]);
    expect(winners[0].evidence[0]).toMatchObject({
      signal: 'views',
      tier: 'breakout',
    });
  });
});

describe('YouTube is available only in the Genfeed app (winners)', () => {
  const query = { brandId: 'brand-a', organizationId: 'org-a' };

  it.each(OUTSIDE_CALLERS)(
    'leaves YouTube out of the latest-row lookup for %s',
    async (_caller, context) => {
      const { queryRaw, service } = createService([]);

      await runWithActionOrigin(context, () => service.findWinners(query, NOW));

      expect(queryRaw.mock.calls[0][0].sql).toContain(`<> 'youtube'`);
    },
  );

  it.each(IN_APP_CALLERS)(
    'keeps YouTube in the latest-row lookup for %s',
    async (_caller, context) => {
      const { queryRaw, service } = createService([]);

      await runWithActionOrigin(context, () => service.findWinners(query, NOW));

      expect(queryRaw.mock.calls[0][0].sql).not.toContain(`'youtube'`);
    },
  );

  it.each(OUTSIDE_CALLERS)(
    'refuses an explicit YouTube winners request for %s',
    async (_caller, context) => {
      const { queryRaw, service } = createService([]);

      await expect(
        runWithActionOrigin(context, () =>
          service.findWinners({ ...query, platform: 'youtube' }, NOW),
        ),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      expect(queryRaw).not.toHaveBeenCalled();
    },
  );
});
