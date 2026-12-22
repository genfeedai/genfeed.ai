import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { rowsMatchingPlatformWhere } from '@api/action-origin/youtube-rows.testing';
import {
  CampaignPerformanceService,
  rollupCampaignMetric,
} from '@api/collections/campaigns/services/campaign-performance.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ORG_ID = 'org-1';
const BRAND_ID = 'cbrand0000001';
const CAMPAIGN_ID = 'ccampaign0001';

function asMock(fn: unknown) {
  return fn as ReturnType<typeof vi.fn>;
}

describe('rollupCampaignMetric', () => {
  it('returns null when no member post has provider data', () => {
    expect(rollupCampaignMetric(3, [])).toEqual({
      availablePostCount: 0,
      totalPostCount: 3,
      value: null,
    });
  });

  it('sums measured zeros without turning missing siblings into zero', () => {
    expect(rollupCampaignMetric(2, [0])).toEqual({
      availablePostCount: 1,
      totalPostCount: 2,
      value: 0,
    });
  });
});

describe('CampaignPerformanceService', () => {
  const prisma = asPrismaService({
    campaign: { findFirst: vi.fn() },
    post: { findMany: vi.fn() },
    postAnalytics: { findMany: vi.fn() },
  });
  let service: CampaignPerformanceService;

  beforeEach(() => {
    vi.resetAllMocks();
    service = new CampaignPerformanceService(prisma);
  });

  it('keeps campaign views unavailable when no post has analytics rows', async () => {
    asMock(prisma.campaign.findFirst).mockResolvedValue({
      brandId: BRAND_ID,
      id: CAMPAIGN_ID,
    });
    asMock(prisma.post.findMany).mockResolvedValue([
      {
        id: 'cpost00000001',
        platform: 'instagram',
        targetExecutionState: 'published',
      },
      { id: 'cpost00000002', platform: 'x', targetExecutionState: 'draft' },
    ]);
    asMock(prisma.postAnalytics.findMany).mockResolvedValue([]);

    const result = await service.getPerformance(ORG_ID, CAMPAIGN_ID);

    expect(result.organic.views.value).toBeNull();
    expect(result.organic.views.availablePostCount).toBe(0);
    expect(result.organic.clicks.value).toBeNull();
    expect(result.posts[0]?.views).toBeNull();
    expect(result.postCounts).toEqual({ published: 1, draft: 1 });
  });

  it('sums only posts that have analytics in the window', async () => {
    asMock(prisma.campaign.findFirst).mockResolvedValue({
      brandId: BRAND_ID,
      id: CAMPAIGN_ID,
    });
    asMock(prisma.post.findMany).mockResolvedValue([
      {
        id: 'cpost00000001',
        platform: 'instagram',
        targetExecutionState: 'published',
      },
      { id: 'cpost00000002', platform: 'x', targetExecutionState: 'published' },
    ]);
    asMock(prisma.postAnalytics.findMany).mockResolvedValue([
      {
        postId: 'cpost00000001',
        platform: 'INSTAGRAM',
        totalComments: 1,
        totalLikes: 4,
        totalSaves: 0,
        totalShares: 2,
        totalViews: 50,
      },
    ]);

    const result = await service.getPerformance(ORG_ID, CAMPAIGN_ID, {
      endDate: '2026-09-02',
      startDate: '2026-08-26',
    });

    expect(result.organic.views).toEqual({
      availablePostCount: 1,
      totalPostCount: 2,
      value: 50,
    });
    expect(result.organic.engagements.value).toBe(7);
    expect(result.posts[0]?.views).toBe(50);
    expect(result.posts[1]?.views).toBeNull();
    expect(result.byPlatform[0]?.platform).toBe('instagram');
  });

  it('sums X impressions per post and keeps posts without impressions unavailable', async () => {
    asMock(prisma.campaign.findFirst).mockResolvedValue({
      brandId: BRAND_ID,
      id: CAMPAIGN_ID,
    });
    asMock(prisma.post.findMany).mockResolvedValue([
      {
        id: 'cpost00000001',
        platform: 'twitter',
        targetExecutionState: 'published',
      },
      {
        id: 'cpost00000002',
        platform: 'twitter',
        targetExecutionState: 'published',
      },
      {
        id: 'cpost00000003',
        platform: 'twitter',
        targetExecutionState: 'published',
      },
    ]);
    const row = (postId: string, impressions: number | null) => ({
      impressions,
      platform: 'TWITTER',
      postId,
      totalComments: 0,
      totalLikes: 1,
      totalSaves: 0,
      totalShares: 0,
      totalViews: 0,
    });
    asMock(prisma.postAnalytics.findMany).mockResolvedValue([
      row('cpost00000001', 400),
      row('cpost00000001', 100),
      row('cpost00000001', null),
      row('cpost00000002', null),
    ]);

    const result = await service.getPerformance(ORG_ID, CAMPAIGN_ID);

    expect(result.posts.map((post) => post.impressions)).toEqual([
      500,
      null,
      null,
    ]);
    expect(result.organic.impressions).toEqual({
      availablePostCount: 1,
      totalPostCount: 3,
      value: 500,
    });
    expect(result.byPlatform[0]?.impressions.value).toBe(500);
  });

  it('rejects a missing campaign', async () => {
    asMock(prisma.campaign.findFirst).mockResolvedValue(null);
    await expect(
      service.getPerformance(ORG_ID, CAMPAIGN_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('YouTube is available only in the Genfeed app', () => {
    const posts = [
      {
        id: 'cpost-yt',
        platform: 'youtube',
        targetExecutionState: 'published',
      },
      {
        id: 'cpost-ig',
        platform: 'instagram',
        targetExecutionState: 'published',
      },
      { id: 'cpost-new', platform: null, targetExecutionState: 'draft' },
    ];
    const analytics = (postId: string, platform: string, views: number) => ({
      impressions: null,
      platform,
      postId,
      totalComments: 0,
      totalLikes: 0,
      totalSaves: 0,
      totalShares: 0,
      totalViews: views,
    });
    const rows = [
      analytics('cpost-yt', 'YOUTUBE', 1000),
      analytics('cpost-ig', 'INSTAGRAM', 50),
    ];

    beforeEach(() => {
      asMock(prisma.campaign.findFirst).mockResolvedValue({
        brandId: BRAND_ID,
        id: CAMPAIGN_ID,
      });
      asMock(prisma.post.findMany).mockImplementation(
        ({
          where,
        }: {
          where: Parameters<typeof rowsMatchingPlatformWhere>[1];
        }) => Promise.resolve(rowsMatchingPlatformWhere(posts, where)),
      );
      asMock(prisma.postAnalytics.findMany).mockImplementation(
        ({
          where,
        }: {
          where: Parameters<typeof rowsMatchingPlatformWhere>[1];
        }) => Promise.resolve(rowsMatchingPlatformWhere(rows, where)),
      );
    });

    it.each(OUTSIDE_CALLERS)(
      'leaves YouTube posts and their views out for %s',
      async (_caller, context) => {
        const result = await runWithActionOrigin(context, () =>
          service.getPerformance(ORG_ID, CAMPAIGN_ID),
        );

        expect(result.posts.map((post) => post.platform)).not.toContain(
          'youtube',
        );
        expect(result.posts).toHaveLength(2);
        expect(result.organic.views.value).toBe(50);
        expect(result.byPlatform.map((entry) => entry.platform)).toEqual([
          'instagram',
        ]);
      },
    );

    it.each(IN_APP_CALLERS)(
      'keeps YouTube posts and their views for %s',
      async (_caller, context) => {
        const result = await runWithActionOrigin(context, () =>
          service.getPerformance(ORG_ID, CAMPAIGN_ID),
        );

        expect(result.posts).toHaveLength(3);
        expect(result.organic.views.value).toBe(1050);
      },
    );

    it('keeps YouTube posts with no caller context', async () => {
      const result = await service.getPerformance(ORG_ID, CAMPAIGN_ID);

      expect(result.organic.views.value).toBe(1050);
    });
  });
});
