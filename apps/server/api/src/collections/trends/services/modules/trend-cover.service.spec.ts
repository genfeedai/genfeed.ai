import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { TrendCoverService } from '@api/collections/trends/services/modules/trend-cover.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { UnprocessableEntityException } from '@nestjs/common';
import { of, throwError } from 'rxjs';

interface StoredRow {
  data: Record<string, unknown>;
  id: string;
}

describe('TrendCoverService', () => {
  const user = { organizationId: 'org-1' } as AuthenticatedUser;

  let videos: Map<string, StoredRow>;
  let sourcePosts: Map<string, StoredRow>;
  let sourcePostColumns: Map<string, string | null>;
  let oembedCalls: string[];
  let uploads: Array<{ name: string; url: string }>;
  let isOEmbedDown: boolean;
  let service: TrendCoverService;

  beforeEach(() => {
    videos = new Map([
      [
        'v1',
        {
          data: {
            platform: 'tiktok',
            thumbnailUrl: 'https://p16-sign.tiktokcdn.com/expired.jpeg',
            videoUrl: 'https://www.tiktok.com/@creator/video/1',
          },
          id: 'v1',
        },
      ],
    ]);
    sourcePosts = new Map([
      [
        'p1',
        {
          data: { organizationId: 'org-1' },
          id: 'p1',
        },
      ],
    ]);
    sourcePostColumns = new Map([['p1', 'https://expired.tiktokcdn.com/a']]);
    oembedCalls = [];
    uploads = [];
    isOEmbedDown = false;

    const prisma = {
      $executeRaw: vi.fn(
        async (strings: TemplateStringsArray, ...values: unknown[]) => {
          const sql = strings.join('?');
          const rows = sql.includes('"source_posts"') ? sourcePosts : videos;
          const json = values[0] as string;
          const id = values[values.length - 1] as string;
          const row = rows.get(id);
          if (row) {
            row.data = { ...row.data, ...JSON.parse(json) };
          }
          if (sql.includes('"source_posts"')) {
            sourcePostColumns.set(id, values[1] as string);
          }
          return 1;
        },
      ),
      sourcePost: {
        findFirst: vi.fn(
          async ({
            where,
          }: {
            where: { id: string; organizationId: string };
          }) => {
            const row = sourcePosts.get(where.id);
            return row && row.data.organizationId === where.organizationId
              ? {
                  id: row.id,
                  platform: 'tiktok',
                  raw: row.data,
                  sourceUrl: 'https://www.tiktok.com/@creator/video/2',
                }
              : null;
          },
        ),
      },
      trendSourceReference: { findFirst: vi.fn(async () => null) },
      trendingVideo: {
        findFirst: vi.fn(
          async ({ where }: { where: { id: string } }) =>
            videos.get(where.id) ?? null,
        ),
      },
    };
    const http = {
      get: vi.fn((_url: string, config: { params: { url: string } }) => {
        oembedCalls.push(config.params.url);
        if (isOEmbedDown) {
          return throwError(() => new Error('oEmbed down'));
        }
        return of({
          data: { thumbnail_url: 'https://p16-sign.tiktokcdn.com/fresh.jpeg' },
        });
      }),
    };
    const thumbnails = {
      uploadCover: vi.fn(
        async (_platform: string, name: string, url: string) => {
          uploads.push({ name, url });
          return {
            thumbnailStorageKey: `trend-thumbnails/tiktok/${name}`,
            thumbnailUrl: `https://cdn.test/trend-thumbnails/tiktok/${name}`,
          };
        },
      ),
    };
    service = new TrendCoverService(
      prisma as never,
      http as never,
      thumbnails as never,
      { warn: vi.fn() } as never,
    );
  });

  it('copies a fresh TikTok cover to storage and saves it on the row', async () => {
    const result = await service.getVideoCover('v1');

    expect(result.thumbnailUrl).toBe(
      'https://cdn.test/trend-thumbnails/tiktok/v1',
    );
    expect(oembedCalls).toEqual(['https://www.tiktok.com/@creator/video/1']);
    expect(uploads).toEqual([
      { name: 'v1', url: 'https://p16-sign.tiktokcdn.com/fresh.jpeg' },
    ]);
    expect(videos.get('v1')?.data).toMatchObject({
      thumbnailStorageKey: 'trend-thumbnails/tiktok/v1',
      thumbnailUrl: result.thumbnailUrl,
    });
  });

  it('returns a stored cover without asking TikTok again', async () => {
    await service.getVideoCover('v1');
    await service.getVideoCover('v1');

    expect(oembedCalls).toHaveLength(1);
    expect(uploads).toHaveLength(1);
  });

  it('repairs a video once when two tiles ask together', async () => {
    await Promise.all([
      service.getVideoCover('v1'),
      service.getVideoCover('v1'),
    ]);

    expect(oembedCalls).toHaveLength(1);
  });

  it('updates the cover column of a followed source post in the caller organization', async () => {
    const result = await service.getSourcePostCover('p1', user);

    expect(sourcePostColumns.get('p1')).toBe(result.thumbnailUrl);
    await expect(
      service.getSourcePostCover('p1', {
        organizationId: 'org-2',
      } as AuthenticatedUser),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses platforms other than TikTok and pages off TikTok', async () => {
    videos.set('yt', {
      data: {
        platform: 'youtube',
        videoUrl: 'https://www.youtube.com/watch?v=a',
      },
      id: 'yt',
    });
    videos.set('bad', {
      data: { platform: 'tiktok', videoUrl: 'http://169.254.169.254/latest' },
      id: 'bad',
    });

    await expect(service.getVideoCover('yt')).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    await expect(service.getVideoCover('bad')).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    expect(oembedCalls).toEqual([]);
  });

  it('answers unprocessable when TikTok has no cover and saves nothing', async () => {
    isOEmbedDown = true;

    await expect(service.getVideoCover('v1')).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    expect(uploads).toEqual([]);
    expect(videos.get('v1')?.data.thumbnailStorageKey).toBeUndefined();
  });
});
