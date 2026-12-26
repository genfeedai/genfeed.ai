import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { normalizePostDocument } from '@api/collections/posts/services/post-document-projection.util';
import { PUBLISHED_AND_LIVE_WHERE } from '@api/collections/posts/services/post-provider-draft.filter';
import { AnalyticsExportService } from '@api/endpoints/analytics/analytics-export.service';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';

describe('AnalyticsExportService', () => {
  const scope = {
    organizationId: 'org-1',
    brandId: 'brand-1',
    startDate: '2026-07-01',
    endDate: '2026-07-12',
  };
  const published = {
    ...scope,
    id: 'post-1',
    label: 'Launch',
    platform: 'instagram',
    credential: null,
    status: 'draft',
    targetExecutionState: 'published',
    publicationDate: new Date('2026-07-04'),
    publishedAt: new Date('2026-07-04'),
    visibility: 'public',
  };
  const findAll = vi.fn();
  const $queryRaw = vi.fn();
  const service = new AnalyticsExportService(
    { findAll } as never,
    { $queryRaw } as never,
  );

  beforeEach(() => {
    findAll
      .mockReset()
      .mockResolvedValue({ docs: [normalizePostDocument(published)] });
    $queryRaw.mockReset().mockResolvedValue([]);
  });

  it('exports one live post stored as draft with the period gains and no connected account', async () => {
    findAll.mockImplementation(({ where }) => ({
      docs:
        where.status && where.status !== published.status
          ? []
          : [normalizePostDocument(published)],
    }));
    $queryRaw.mockResolvedValue([
      {
        postId: published.id,
        platform: 'INSTAGRAM',
        totalViews: 123n,
        totalLikes: 12n,
        totalComments: 3n,
      },
      {
        postId: published.id,
        platform: 'TWITTER',
        totalViews: 900n,
        totalLikes: 42n,
        totalComments: 6n,
      },
    ]);

    const csv = await service.exportData(
      'csv',
      ['title', 'platform', 'status', 'views', 'likes', 'comments'],
      scope,
    );

    expect(csv).toBe(
      'title,platform,status,views,likes,comments\nLaunch,instagram,public,123,12,3',
    );
    expect(findAll.mock.calls[0][0].where).toMatchObject(
      PUBLISHED_AND_LIVE_WHERE,
    );
  });

  it('keeps tenant, assigned brands, platform, post and date limits on the export', async () => {
    await runWithBrandLimit(['brand-1'], () =>
      service.exportData('csv', ['views'], {
        ...scope,
        platform: 'instagram',
        postId: 'post-1',
      }),
    );
    const range = {
      gte: new Date('2026-07-01T00:00:00.000Z'),
      lte: new Date('2026-07-12T23:59:59.999Z'),
    };
    expect(findAll.mock.calls[0][0].where).toMatchObject({
      organizationId: 'org-1',
      brandId: 'brand-1',
      isDeleted: false,
      platform: 'instagram',
      id: 'post-1',
      OR: [
        { publicationDate: range },
        { publicationDate: null, publishedAt: range },
      ],
    });
    expect(findAll.mock.calls[0][1].limit).toBe(5000);
    const query = $queryRaw.mock.calls[0][0];
    expect(query.sql).toContain('FROM post_gains');
    expect(query.values).toEqual(
      expect.arrayContaining([
        'org-1',
        'brand-1',
        'INSTAGRAM',
        ['brand-1'],
        ['post-1'],
        range.gte,
        range.lte,
      ]),
    );
  });

  it('keeps unavailable metrics blank and measured zeroes numeric', async () => {
    $queryRaw.mockResolvedValue([
      {
        postId: 'post-1',
        platform: 'INSTAGRAM',
        totalViews: null,
        totalLikes: 0n,
        totalComments: 0n,
      },
    ]);
    expect(
      await service.exportData('csv', ['views', 'likes', 'comments'], scope),
    ).toBe('views,likes,comments\n,0,0');
  });

  it('exports a post without measurements and escapes spreadsheet formulas', async () => {
    findAll.mockResolvedValue({
      docs: [
        {
          ...published,
          label: '=1+2',
          platform: null,
          credential: { platform: 'TWITTER' },
        },
      ],
    });
    expect(
      await service.exportData('csv', ['title', 'platform', 'views'], scope),
    ).toBe("title,platform,views\n'=1+2,twitter,");
  });

  it('writes an XLSX workbook', async () => {
    expect(await service.exportData('xlsx', ['title'], scope)).toBeInstanceOf(
      Buffer,
    );
  });

  it('returns only headers when no posts match', async () => {
    findAll.mockResolvedValue({ docs: [] });
    expect(
      await service.exportData('csv', ['id', 'title', 'views'], scope),
    ).toBe('id,title,views');
    expect($queryRaw).not.toHaveBeenCalled();
  });

  it('rejects excessive ranges and unknown columns before querying', async () => {
    await expect(
      service.exportData('csv', ['id'], { ...scope, startDate: '2024-01-01' }),
    ).rejects.toThrow('at most 366 days');
    await expect(service.exportData('csv', ['secret'], scope)).rejects.toThrow(
      'Invalid analytics export fields',
    );
    expect(findAll).not.toHaveBeenCalled();
  });

  describe('YouTube is available only in the Genfeed app', () => {
    beforeEach(() => {
      findAll.mockResolvedValue({
        docs: [
          { ...published, platform: 'youtube', id: 'yt-post' },
          {
            ...published,
            platform: null,
            credential: { platform: 'YOUTUBE' },
            id: 'yt-linked',
          },
          published,
        ],
      });
    });
    it.each(OUTSIDE_CALLERS)(
      'leaves YouTube out for %s',
      async (_caller, context) => {
        expect(
          await runWithActionOrigin(context, () =>
            service.exportData('csv', ['id'], scope),
          ),
        ).toBe('id\npost-1');
      },
    );
    it.each(IN_APP_CALLERS)(
      'includes YouTube for %s',
      async (_caller, context) => {
        expect(
          await runWithActionOrigin(context, () =>
            service.exportData('csv', ['id'], scope),
          ),
        ).toBe('id\nyt-post\nyt-linked\npost-1');
      },
    );
    it('includes YouTube with no caller context', async () => {
      expect(await service.exportData('csv', ['id'], scope)).toContain(
        'yt-post',
      );
    });
    it.each(OUTSIDE_CALLERS)(
      'refuses explicit YouTube requests for %s',
      async (_caller, context) => {
        await expect(
          runWithActionOrigin(context, () =>
            service.exportData('csv', ['id'], {
              ...scope,
              platform: 'youtube',
            }),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
        expect(findAll).not.toHaveBeenCalled();
      },
    );
  });
});
