import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { AnalyticsAggregationService } from '@api/collections/posts/services/analytics-aggregation.service';
import {
  mapDailyPostMetrics,
  mapInstagramPostMetrics,
} from '@api/collections/posts/services/post-analytics-platform-metrics';
import { WhatWorkedService } from '@api/collections/posts/services/what-worked.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { captureLearningMetrics } from '@genfeedai/contracts/interfaces/analytics/content-learning.interface';
import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

function top(postId: string, platform: string, views: number, title = postId) {
  return {
    comments: 0,
    description: `${title} description`,
    engagementRate: 0,
    ingredientId: '',
    likes: 0,
    platform,
    postId,
    publishDate: new Date('2026-11-20T10:00:00.000Z'),
    saves: views / 10,
    shares: 0,
    title,
    totalEngagement: 0,
    url: `https://example.com/${postId}`,
    views,
  };
}

describe('WhatWorkedService', () => {
  let service: WhatWorkedService;
  const aggregation = {
    assertBrandInScope: vi.fn(),
    getTopPerformingContent: vi.fn(),
  };
  const prisma = {
    post: { findMany: vi.fn() },
    postAnalytics: { findMany: vi.fn(), groupBy: vi.fn() },
    postIngredient: { findMany: vi.fn() },
    sourcePost: { findMany: vi.fn() },
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    aggregation.getTopPerformingContent.mockResolvedValue([
      top('p-video', 'instagram', 5000, 'A video'),
      top('p-image', 'instagram', 4000, 'An image'),
      top('p-tiktok', 'tiktok', 3000),
      top('p-link', 'twitter', 2000, 'Untitled'),
    ]);
    prisma.postIngredient.findMany.mockResolvedValue([
      {
        ingredient: { category: 'VIDEO' },
        ingredientId: 'ing-v',
        postId: 'p-video',
      },
      {
        ingredient: { category: 'IMAGE' },
        ingredientId: 'ing-i',
        postId: 'p-image',
      },
      {
        ingredient: { category: 'VIDEO' },
        ingredientId: 'ing-t',
        postId: 'p-tiktok',
      },
      // A second media of the same post never replaces the first.
      {
        ingredient: { category: 'IMAGE' },
        ingredientId: 'ing-x',
        postId: 'p-video',
      },
    ]);
    prisma.sourcePost.findMany.mockResolvedValue([]);
    prisma.post.findMany.mockResolvedValue([]);
    prisma.postAnalytics.findMany.mockResolvedValue([]);
    prisma.postAnalytics.groupBy.mockResolvedValue([
      { _max: { averageWatchTimeSeconds: 11.6 }, postId: 'p-video' },
      { _max: { averageWatchTimeSeconds: 0 }, postId: 'p-image' },
    ]);
    const module = await Test.createTestingModule({
      providers: [
        WhatWorkedService,
        { provide: AnalyticsAggregationService, useValue: aggregation },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get(WhatWorkedService);
  });

  const base = { limit: 5, organizationId: 'org-1', periodDays: 30 };

  it('ranks the brand’s own posts with their numbers and first media', async () => {
    const items = await service.readOwn(base);

    expect(items.map((item) => item.id)).toEqual([
      'p-video',
      'p-image',
      'p-tiktok',
      'p-link',
    ]);
    expect(items[0]).toMatchObject({
      averageWatchSeconds: 12,
      media: { ingredientId: 'ing-v', kind: 'video' },
      saves: 500,
      source: 'own',
      url: 'https://example.com/p-video',
      views: 5000,
    });
    // No watch time reported, or a zero, is left out rather than shown as 0s.
    expect(items[1]).not.toHaveProperty('averageWatchSeconds');
    expect(items[3]).not.toHaveProperty('media');
    expect(items[3].title).toBe('Untitled description');
  });

  it('gives its media a link, so delivery can grant it', async () => {
    prisma.postIngredient.findMany.mockResolvedValueOnce([
      {
        ingredient: {
          category: 'VIDEO',
          cdnUrl: 'https://cdn.genfeed.ai/v.mp4',
        },
        ingredientId: 'ing-v',
        postId: 'p-video',
      },
    ]);

    const [first] = await service.readOwn(base);

    expect(first.media).toEqual({
      ingredientId: 'ing-v',
      kind: 'video',
      url: 'https://cdn.genfeed.ai/v.mp4',
    });
  });

  it('names the account a post went out on, never a removed or foreign one', async () => {
    const credential = {
      externalAvatar: 'https://pbs.twimg.com/a.png',
      externalHandle: 'genfeed',
      externalName: 'Genfeed',
      isDeleted: false,
      label: null,
      organizationId: 'org-1',
    };
    prisma.post.findMany.mockResolvedValueOnce([
      { credential, id: 'p-video' },
      { credential: { ...credential, isDeleted: true }, id: 'p-image' },
      {
        credential: { ...credential, organizationId: 'org-2' },
        id: 'p-tiktok',
      },
      { credential: null, id: 'p-link' },
    ]);

    const items = await service.readOwn(base);

    expect(items[0].author).toEqual({
      avatarUrl: 'https://pbs.twimg.com/a.png',
      handle: 'genfeed',
      name: 'Genfeed',
    });
    for (const item of items.slice(1))
      expect(item).not.toHaveProperty('author');
    expect(prisma.post.findMany.mock.calls[0][0].where).toMatchObject({
      isDeleted: false,
      organizationId: 'org-1',
    });
  });

  it('never names a post after another brand’s account', async () => {
    prisma.post.findMany.mockResolvedValueOnce([
      {
        brandId: 'brand-1',
        credential: {
          brandId: 'brand-2',
          externalAvatar: null,
          externalHandle: 'other',
          externalName: 'Other',
          isDeleted: false,
          label: null,
          organizationId: 'org-1',
        },
        id: 'p-video',
      },
    ]);

    const [first] = await service.readOwn(base);

    expect(first).not.toHaveProperty('author');
  });

  it('keeps LinkedIn member evidence on the matching ranked post', async () => {
    aggregation.getTopPerformingContent.mockResolvedValueOnce([
      top('p-li', 'linkedin', 9),
    ]);
    const linkedInMemberStatistics = {
      isAvailable: true,
      sends: 0,
      profileViews: 4,
    };
    prisma.postAnalytics.findMany.mockResolvedValueOnce([
      { postId: 'p-li', metricAvailability: {}, linkedInMemberStatistics },
    ]);
    expect(await service.readOwn(base)).toMatchObject([
      { id: 'p-li', linkedInMemberStatistics },
    ]);
  });
  it('shows a stored zero only when the platform reported it', async () => {
    aggregation.getTopPerformingContent.mockResolvedValueOnce([
      { ...top('p-unread', 'instagram', 10), saves: 0 },
      { ...top('p-read', 'instagram', 9), saves: 0 },
    ]);
    prisma.postAnalytics.findMany.mockResolvedValueOnce([
      {
        metricAvailability: mapDailyPostMetrics(
          mapInstagramPostMetrics({
            comments: 0,
            learningMetrics: captureLearningMetrics(
              { comments_count: 0, saved: 0 },
              {
                comments: 'comments_count',
                likes: 'like_count',
                saves: 'saved',
              },
            ),
            likes: 0,
            views: 9,
          }),
          'cred-1',
        ).metricAvailability,
        postId: 'p-read',
      },
    ]);

    const [unread, read] = await service.readOwn(base);

    for (const count of ['comments', 'likes', 'saves', 'shares'])
      expect(unread).not.toHaveProperty(count);
    expect(read).toMatchObject({ comments: 0, saves: 0 });
    expect(read).not.toHaveProperty('likes');
    expect(prisma.postAnalytics.findMany.mock.calls[0][0].where).toMatchObject({
      organizationId: 'org-1',
    });
  });

  it('gives a post without a view count its impressions, under their own name', async () => {
    aggregation.getTopPerformingContent.mockResolvedValueOnce([
      { ...top('p-text', 'twitter', 0), likes: 41 },
    ]);
    prisma.postAnalytics.findMany.mockResolvedValueOnce([
      {
        impressions: 31_200,
        metricAvailability: { views: 'unavailable' },
        postId: 'p-text',
      },
    ]);

    const [item] = await service.readOwn(base);

    expect(item).toMatchObject({
      id: 'p-text',
      impressions: 31_200,
      likes: 41,
    });
    expect(item).not.toHaveProperty('views');
  });

  it('reads the faces of posts inside the organization only', async () => {
    const faces = await service.readPostFaces('org-1', ['p-video', 'p-link']);

    expect(faces.get('p-video')).toMatchObject({
      media: { ingredientId: 'ing-v', kind: 'video' },
    });
    expect(faces.get('p-link')).toEqual({});
    for (const { findMany } of [prisma.postIngredient, prisma.post]) {
      expect(JSON.stringify(findMany.mock.calls[0][0].where)).toContain(
        'org-1',
      );
    }
  });

  it('keeps only the format asked for', async () => {
    const videos = await service.readOwn({ ...base, format: 'video' });
    expect(videos.map((item) => item.id)).toEqual(['p-video', 'p-tiktok']);

    const images = await service.readOwn({ ...base, format: 'image' });
    expect(images.map((item) => item.id)).toEqual(['p-image']);
  });

  it('keeps only the platform asked for and stops at the limit', async () => {
    const instagram = await service.readOwn({ ...base, platform: 'Instagram' });
    expect(instagram.map((item) => item.id)).toEqual(['p-video', 'p-image']);

    const one = await service.readOwn({ ...base, limit: 1 });
    expect(one).toHaveLength(1);
  });

  it('checks the brand is in scope before it reads anything', async () => {
    aggregation.assertBrandInScope.mockRejectedValueOnce(new Error('no'));

    await expect(
      service.readOwn({ ...base, brandId: 'brand-9' }),
    ).rejects.toThrow('no');
    expect(aggregation.getTopPerformingContent).not.toHaveBeenCalled();
  });

  it('returns nothing, and reads no media, when no post or import matches', async () => {
    aggregation.getTopPerformingContent.mockResolvedValueOnce([]);

    expect(await service.readOwn(base)).toEqual([]);
    expect(prisma.postIngredient.findMany).not.toHaveBeenCalled();
  });

  describe('posts imported from the brand’s own accounts', () => {
    function imported(
      id: string,
      views: number,
      overrides: Record<string, unknown> = {},
    ) {
      return {
        authorAvatarUrl: null,
        authorDisplayName: 'Glow Studio',
        authorHandle: 'glow',
        contentType: 'reel',
        externalId: `ext-${id}`,
        id,
        mediaUrls: [`https://cdn.example.com/${id}.mp4`],
        metrics: { likes: 10, saves: 42, views },
        platform: 'instagram',
        publishedAt: new Date('2026-11-25T09:00:00.000Z'),
        sourceUrl: `https://instagram.com/reel/${id}`,
        text: `Reel ${id} caption`,
        thumbnailUrl: `https://cdn.example.com/${id}.jpg`,
        ...overrides,
      };
    }

    it('ranks an import among the brand’s posts by its own numbers', async () => {
      prisma.sourcePost.findMany.mockResolvedValueOnce([
        imported('sp-reel', 4500),
      ]);

      const items = await service.readOwn(base);

      expect(items.map((item) => item.id)).toEqual([
        'p-video',
        'sp-reel',
        'p-image',
        'p-tiktok',
        'p-link',
      ]);
      // Comments and shares were not reported, so neither is a zero.
      expect(items[1]).toEqual({
        author: { handle: 'glow', name: 'Glow Studio' },
        coverUrl: 'https://cdn.example.com/sp-reel.jpg',
        id: 'sp-reel',
        likes: 10,
        platform: 'instagram',
        postedAt: '2026-11-25T09:00:00.000Z',
        saves: 42,
        source: 'own',
        title: 'Reel sp-reel caption',
        url: 'https://instagram.com/reel/sp-reel',
        views: 4500,
      });
    });

    it('reads only the brand’s own connected accounts, never competitors', async () => {
      await service.readOwn({
        ...base,
        brandId: 'brand-1',
        platform: 'Instagram',
      });

      const where = prisma.sourcePost.findMany.mock.calls[0][0].where;
      expect(where).toMatchObject({
        brandId: 'brand-1',
        isDeleted: false,
        organizationId: 'org-1',
        platform: { equals: 'instagram', mode: 'insensitive' },
        source: { is: { isDeleted: false, sourceType: 'own-account' } },
      });
    });

    it('takes an import’s format from its content type', async () => {
      prisma.sourcePost.findMany.mockResolvedValue([
        imported('sp-reel', 4500),
        imported('sp-photo', 4400, { contentType: 'post' }),
        imported('sp-text', 4300, { contentType: 'post', mediaUrls: [] }),
      ]);

      const videos = await service.readOwn({ ...base, format: 'video' });
      expect(videos.map((item) => item.id)).toEqual([
        'p-video',
        'sp-reel',
        'p-tiktok',
      ]);
      const images = await service.readOwn({ ...base, format: 'image' });
      expect(images.map((item) => item.id)).toEqual(['sp-photo', 'p-image']);
      const any = await service.readOwn({ ...base, limit: 10 });
      expect(any.map((item) => item.id)).toContain('sp-text');
    });

    it('counts a post once when Genfeed published it and it was imported too', async () => {
      prisma.sourcePost.findMany.mockResolvedValueOnce([
        imported('sp-dup', 9000, { externalId: 'ig-123' }),
      ]);
      prisma.post.findMany.mockResolvedValueOnce([
        { externalId: 'ig-123', id: 'p-video', platform: 'instagram' },
      ]);

      const items = await service.readOwn(base);

      expect(items.map((item) => item.id)).toEqual([
        'p-video',
        'p-image',
        'p-tiktok',
        'p-link',
      ]);
      expect(prisma.post.findMany.mock.calls[0][0].where).toMatchObject({
        externalId: { in: ['ig-123'] },
        isDeleted: false,
        organizationId: 'org-1',
      });
    });

    it('shows an import saved to the Library under its post, with its media', async () => {
      prisma.sourcePost.findMany.mockResolvedValueOnce([
        imported('sp-saved', 6000, { externalId: 'ig-456' }),
      ]);
      prisma.post.findMany.mockResolvedValueOnce([
        { externalId: 'ig-456', id: 'p-saved', platform: 'instagram' },
      ]);
      prisma.postIngredient.findMany.mockResolvedValueOnce([
        {
          ingredient: { category: 'VIDEO' },
          ingredientId: 'ing-saved',
          postId: 'p-saved',
        },
      ]);

      const items = await service.readOwn(base);

      expect(items[0]).toMatchObject({
        id: 'p-saved',
        media: { ingredientId: 'ing-saved', kind: 'video' },
        views: 6000,
      });
    });

    it('never shows an import under another brand’s post', async () => {
      prisma.sourcePost.findMany.mockResolvedValueOnce([
        imported('sp-mine', 6000, { brandId: 'brand-1', externalId: 'ig-789' }),
      ]);
      prisma.post.findMany.mockResolvedValueOnce([
        {
          brandId: 'brand-2',
          externalId: 'ig-789',
          id: 'p-theirs',
          platform: 'instagram',
        },
      ]);

      const items = await service.readOwn({ ...base, brandId: 'brand-1' });

      expect(items[0].id).toBe('sp-mine');
    });

    it('ranks by impressions without calling them views', async () => {
      prisma.sourcePost.findMany.mockResolvedValueOnce([
        imported('sp-seen', 0, { metrics: { impressions: 4500, likes: 10 } }),
      ]);

      const items = await service.readOwn(base);

      expect(items[1]).toMatchObject({
        id: 'sp-seen',
        impressions: 4500,
        likes: 10,
      });
      expect(items[1]).not.toHaveProperty('views');
    });

    it('never ranks a reply or a thread segment as a reference', async () => {
      aggregation.getTopPerformingContent.mockResolvedValueOnce([]);
      const tweet = (id: string, views: number, raw: unknown, text = 'Hi') =>
        imported(id, views, {
          contentType: 'tweet',
          mediaUrls: [],
          platform: 'twitter',
          raw,
          text,
        });
      prisma.sourcePost.findMany.mockResolvedValueOnce([
        tweet('sp-reply', 90_000, { authorId: 'me', inReplyToId: 'them' }),
        tweet('sp-segment', 80_000, { authorId: 'me', inReplyToId: 'me' }),
        tweet('sp-legacy-reply', 70_000, {}, '@them agreed'),
        tweet('sp-post', 500, { authorId: 'me', inReplyToId: null }),
      ]);

      const items = await service.readOwn(base);

      expect(items.map((item) => item.id)).toEqual(['sp-post']);
    });

    it('lists an import even when Genfeed has no post in the period', async () => {
      aggregation.getTopPerformingContent.mockResolvedValueOnce([]);
      prisma.sourcePost.findMany.mockResolvedValueOnce([
        imported('sp-only', 300),
      ]);

      const items = await service.readOwn(base);

      expect(items.map((item) => item.id)).toEqual(['sp-only']);
      expect(prisma.postIngredient.findMany).not.toHaveBeenCalled();
    });
  });

  describe('YouTube is available only in the Genfeed app', () => {
    it.each(OUTSIDE_CALLERS)(
      'leaves imported YouTube posts out for %s',
      async (_caller, context) => {
        await runWithActionOrigin(context, () => service.readOwn(base));

        const [{ where }] = prisma.sourcePost.findMany.mock.calls[0];
        expect(where.platform).toEqual({ not: 'youtube' });
      },
    );

    it.each(IN_APP_CALLERS)(
      'keeps imported YouTube posts for %s',
      async (_caller, context) => {
        await runWithActionOrigin(context, () => service.readOwn(base));

        const [{ where }] = prisma.sourcePost.findMany.mock.calls[0];
        expect(where).not.toHaveProperty('platform');
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'refuses an explicit YouTube request for %s',
      async (_caller, context) => {
        await expect(
          runWithActionOrigin(context, () =>
            service.readOwn({ ...base, platform: ' YouTube ' }),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
        expect(aggregation.getTopPerformingContent).not.toHaveBeenCalled();
      },
    );

    it('answers an explicit YouTube request inside the app', async () => {
      await runWithActionOrigin(IN_APP_CALLERS[0][1], () =>
        service.readOwn({ ...base, platform: 'youtube' }),
      );

      const [{ where }] = prisma.sourcePost.findMany.mock.calls[0];
      expect(where.platform).toEqual({
        equals: 'youtube',
        mode: 'insensitive',
      });
    });
  });
});
