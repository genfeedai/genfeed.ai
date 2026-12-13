import { AnalyticsAggregationService } from '@api/collections/posts/services/analytics-aggregation.service';
import { WhatWorkedService } from '@api/collections/posts/services/what-worked.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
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
    postAnalytics: { groupBy: vi.fn() },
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
        contentType: 'reel',
        externalId: `ext-${id}`,
        id,
        mediaUrls: [`https://cdn.example.com/${id}.mp4`],
        metrics: { likes: 10, saves: 42, views },
        platform: 'instagram',
        publishedAt: new Date('2026-11-25T09:00:00.000Z'),
        sourceUrl: `https://instagram.com/reel/${id}`,
        text: `Reel ${id} caption`,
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
      expect(items[1]).toEqual({
        id: 'sp-reel',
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
});
