import { OUTLIER_READ_POST_LIMIT } from '@api/collections/outlier-library/outlier-library-weekly-read.constants';
import { OutlierCreatorReaderService } from '@api/collections/outlier-library/readers/outlier-creator-reader.service';
import { currentApifyCaller } from '@api/services/integrations/apify/utils/apify-caller.context';
import { Platform, SocialSourcePlatform } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

const PUBLISHED = new Date('2026-11-20T10:00:00.000Z');

function reader(options: {
  account?: boolean;
  hasBearer?: boolean;
  instagramPosts?: unknown[];
  tiktokPosts?: unknown[];
  xPosts?: unknown[];
}) {
  const callers: string[] = [];
  const tiktokContexts: object[] = [];
  const xContexts: object[] = [];
  const service = new OutlierCreatorReaderService(
    {
      collectTimeline: async (
        _platform: SocialSourcePlatform,
        _handle: string,
        context: object,
      ) => {
        callers.push(currentApifyCaller());
        tiktokContexts.push(context);
        return { posts: options.tiktokPosts ?? [] };
      },
    } as never,
    {
      collectTimeline: async (
        _platform: SocialSourcePlatform,
        _handle: string,
        context: object,
      ) => ({ context, posts: options.instagramPosts ?? [] }),
    } as never,
    {
      getSingleton: async () =>
        options.account
          ? {
              outlierLibraryInstagramBrandId: 'brand',
              outlierLibraryInstagramCredentialId: 'credential',
              outlierLibraryInstagramOrganizationId: 'org',
            }
          : {},
    } as never,
    {
      canCollect: () => options.hasBearer === true,
      collectTimeline: async (
        _platform: SocialSourcePlatform,
        _handle: string,
        context: object,
      ) => {
        xContexts.push(context);
        return { posts: options.xPosts ?? [] };
      },
    } as never,
  );
  return { callers, service, tiktokContexts, xContexts };
}

describe('OutlierCreatorReaderService', () => {
  it('reads TikTok under the weekly read caller name and keeps only posts with an id, a link and a date', async () => {
    const { callers, service } = reader({
      tiktokPosts: [
        {
          contentUrl: 'https://tiktok.test/v/1',
          createdAt: PUBLISHED,
          id: '1',
          metrics: { comments: 3, likes: 40, views: 1_000 },
          text: 'caption',
        },
        { id: '2', text: 'no link and no date' },
      ],
    });

    const posts = await service.read({
      handle: 'dancer',
      platform: Platform.TIKTOK,
    });

    expect(callers).toEqual(['outlier-library.weekly-read']);
    expect(posts).toEqual([
      expect.objectContaining({
        comments: 3,
        externalId: '1',
        likes: 40,
        url: 'https://tiktok.test/v/1',
        views: 1_000,
      }),
    ]);
  });

  it('keeps the cover link, the avatar and only the counts the platform gave', async () => {
    const { service } = reader({
      tiktokPosts: [
        {
          authorAvatarUrl: 'https://cdn.test/avatar.jpeg',
          contentType: 'video',
          contentUrl: 'https://tiktok.test/v/1',
          createdAt: PUBLISHED,
          id: '1',
          mediaUrls: ['https://cdn.test/1.mp4'],
          metrics: { shares: 0, views: 1_000 },
          text: '',
          thumbnailUrl: 'https://cdn.test/1.jpeg',
        },
      ],
    });

    const [post] = await service.read({
      handle: 'dancer',
      platform: Platform.TIKTOK,
    });

    expect(post).toMatchObject({
      authorAvatarUrl: 'https://cdn.test/avatar.jpeg',
      coverUrl: 'https://cdn.test/1.jpeg',
      saves: null,
      shares: 0,
    });
  });

  it('hands on a video file only where an official read returned one', async () => {
    const base = {
      contentUrl: 'https://example.test/v/1',
      createdAt: PUBLISHED,
      id: '1',
      mediaUrls: ['https://cdn.test/large.mp4'],
      text: '',
    };
    const { service } = reader({
      account: true,
      hasBearer: true,
      instagramPosts: [
        {
          ...base,
          contentType: 'video',
          platform: SocialSourcePlatform.INSTAGRAM,
        },
        {
          ...base,
          contentType: 'post',
          id: '2',
          platform: SocialSourcePlatform.INSTAGRAM,
        },
      ],
      tiktokPosts: [{ ...base, platform: SocialSourcePlatform.TIKTOK }],
      xPosts: [
        {
          ...base,
          compactVideoUrl: 'https://cdn.test/small.mp4',
          contentType: 'video',
          platform: SocialSourcePlatform.TWITTER,
        },
      ],
    });
    const linksOf = async (
      platform: Platform.INSTAGRAM | Platform.TIKTOK | Platform.TWITTER,
    ) =>
      (await service.read({ handle: 'maker', platform })).map(
        ({ videoUrl }) => videoUrl,
      );

    expect(await linksOf(Platform.INSTAGRAM)).toEqual([
      'https://cdn.test/large.mp4',
      null,
    ]);
    expect(await linksOf(Platform.TWITTER)).toEqual([
      'https://cdn.test/small.mp4',
    ]);
    expect(await linksOf(Platform.TIKTOK)).toEqual([null]);
  });

  it('takes the hashtags out of the caption, which is all the platform reads return', async () => {
    const { service } = reader({
      tiktokPosts: [
        {
          contentUrl: 'https://tiktok.test/v/1',
          createdAt: PUBLISHED,
          id: '1',
          text: 'Leg day #gym #WorkoutMotivation',
        },
      ],
    });

    const [post] = await service.read({
      handle: 'lifter',
      platform: Platform.TIKTOK,
    });

    expect(post.hashtags).toEqual(['gym', 'WorkoutMotivation']);
  });

  it('reads TikTok as a platform system read, with no organization to gate it', async () => {
    const { service, tiktokContexts } = reader({ account: true });

    await service.read({ handle: 'dancer', platform: Platform.TIKTOK });

    expect(tiktokContexts).toEqual([
      { limit: expect.any(Number), platformSystemRead: true },
    ]);
  });

  it('waits on Instagram until the reader account is set, and never reads YouTube yet', async () => {
    const without = reader({});
    const withAccount = reader({ account: true });

    expect(await without.service.canRead(Platform.INSTAGRAM)).toBe(false);
    expect(await withAccount.service.canRead(Platform.INSTAGRAM)).toBe(true);
    expect(await withAccount.service.canRead(Platform.YOUTUBE)).toBe(false);
    await expect(
      without.service.read({ handle: 'x', platform: Platform.INSTAGRAM }),
    ).rejects.toThrow('No Instagram reader account');
  });

  it('reads X on the app bearer only, without replies or reposts, and names each post a video or a post', async () => {
    const xPost = (id: string, contentType: string) => ({
      contentType,
      contentUrl: `https://x.test/i/status/${id}`,
      createdAt: PUBLISHED,
      id,
      metrics: { comments: 2, likes: 30, views: 4_000 },
      platform: SocialSourcePlatform.TWITTER,
      text: 'A post',
    });
    const { callers, service, xContexts } = reader({
      hasBearer: true,
      xPosts: [xPost('1', 'tweet'), xPost('2', 'image'), xPost('3', 'video')],
    });

    const posts = await service.read({
      handle: 'writer',
      platform: Platform.TWITTER,
    });

    expect(posts.map((post) => [post.externalId, post.format])).toEqual([
      ['1', 'post'],
      ['2', 'post'],
      ['3', 'video'],
    ]);
    expect(posts[0]).toMatchObject({ comments: 2, likes: 30, views: 4_000 });
    expect(xContexts).toEqual([{ limit: OUTLIER_READ_POST_LIMIT }]);
    expect(callers).toEqual([]);
  });

  it('waits on X until the app bearer is set', async () => {
    expect(await reader({}).service.canRead(Platform.TWITTER)).toBe(false);
    expect(
      await reader({ hasBearer: true }).service.canRead(Platform.TWITTER),
    ).toBe(true);
  });
});
