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
    postAnalytics: { groupBy: vi.fn() },
    postIngredient: { findMany: vi.fn() },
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

  it('returns nothing, and reads no media, when no post matches', async () => {
    aggregation.getTopPerformingContent.mockResolvedValueOnce([]);

    expect(await service.readOwn(base)).toEqual([]);
    expect(prisma.postIngredient.findMany).not.toHaveBeenCalled();
  });
});
