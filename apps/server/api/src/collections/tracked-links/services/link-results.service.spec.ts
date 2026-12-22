import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import { LinkResultsService } from '@api/collections/tracked-links/services/link-results.service';
import type { Prisma } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';

describe('LinkResultsService', () => {
  const makeService = (rows: unknown[] = [], posts: unknown[] = []) => {
    const queryRaw = vi.fn().mockResolvedValue(rows);
    const findMany = vi.fn().mockResolvedValue(posts);
    return {
      findMany,
      readQuery: () => queryRaw.mock.calls[0]?.[0] as Prisma.Sql,
      service: new LinkResultsService(
        asPrismaService({ $queryRaw: queryRaw, post: { findMany } }),
      ),
    };
  };
  const row = (dimension: string, bucket: string, clicks: bigint) => ({
    bucket,
    clicks,
    dimension,
    uniqueClicks: 1n,
  });

  it('groups the counted rows, busiest first and days in order', async () => {
    const { findMany, service } = makeService(
      [
        row('total', 'all', 9n),
        row('date', '2026-12-02', 4n),
        row('date', '2026-12-01', 5n),
        row('referrer', 'direct', 2n),
        row('referrer', 't.co', 7n),
        row('platform', 'twitter', 9n),
        row('campaign', 'Launch', 9n),
        row('post', 'post-1', 8n),
        row('post', 'deleted-post', 1n),
      ],
      [
        {
          brandId: 'brand-1',
          description: 'Caption',
          id: 'post-1',
          label: null,
          platform: 'twitter',
        },
      ],
    );

    const results = await service.getResults('org-1', {});

    expect(results.totals).toEqual({ clicks: 9, uniqueClicks: 1 });
    expect(results.clicksByDate.map(({ date }) => date)).toEqual([
      '2026-12-01',
      '2026-12-02',
    ]);
    expect(results.referrers.map(({ key }) => key)).toEqual(['t.co', 'direct']);
    expect(results.posts).toEqual([
      {
        brandId: 'brand-1',
        clicks: 8,
        label: 'Caption',
        platform: 'twitter',
        postId: 'post-1',
        uniqueClicks: 1,
      },
    ]);
    expect(findMany.mock.calls[0]?.[0].where).toMatchObject({
      organizationId: 'org-1',
    });
  });

  it('reports zero for links nobody has clicked', async () => {
    const { service } = makeService();

    await expect(service.getResults('org-1', {})).resolves.toEqual({
      campaigns: [],
      clicksByDate: [],
      platforms: [],
      posts: [],
      referrers: [],
      totals: { clicks: 0, uniqueClicks: 0 },
    });
  });

  it('counts only the organization, the filters and the whole last day', async () => {
    const { readQuery, service } = makeService();

    await service.getResults('org-1', {
      brandId: 'brand-1',
      endDate: '2026-12-07',
      postId: 'post-1',
      startDate: '2026-12-01',
    });

    const { sql, values } = readQuery();
    expect(sql).toContain('link."organizationId" = ?');
    expect(sql).toContain('link."isDeleted" = false');
    expect(values.slice(0, 5)).toEqual([
      'org-1',
      'brand-1',
      'post-1',
      new Date('2026-12-01T00:00:00.000Z'),
      new Date('2026-12-07T23:59:59.999Z'),
    ]);
  });

  describe.each(OUTSIDE_CALLERS)('for %s', (_name, caller) => {
    it('counts clicks without the YouTube links', async () => {
      const { readQuery, service } = makeService();

      await runWithActionOrigin(caller, () => service.getResults('org-1', {}));

      const { sql, values } = readQuery();
      expect(sql).toMatch(/link\."platform"[^\n]*<> 'youtube'/u);
      expect(sql).toMatch(
        /NOT EXISTS[\s\S]*youtube_post\."id" = link\."postId"/u,
      );
      expect(values.slice(0, 2)).toEqual(['org-1', 'org-1']);
    });

    it('refuses the results of YouTube links', async () => {
      const { findMany, service } = makeService();

      await expect(
        runWithActionOrigin(caller, () =>
          service.getResults('org-1', { platform: 'youtube' }),
        ),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      expect(findMany).not.toHaveBeenCalled();
    });
  });
});
