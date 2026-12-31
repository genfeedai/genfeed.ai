import type { ContentIntelligenceService } from '@api/collections/content-intelligence/services/content-intelligence.service';
import {
  CreatorScraperService,
  type ScrapedPost,
} from '@api/collections/content-intelligence/services/creator-scraper.service';
import type { ApifyService } from '@api/services/integrations/apify/services/apify.service';
import type { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import {
  ContentIntelligencePlatform,
  CreatorAnalysisStatus,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockApifyService = {
  runActor: vi.fn(),
};

const mockTwitterService = {
  getUserByUsername: vi.fn(),
  getUserTimelineByUsername: vi.fn(),
};

const mockContentIntelligenceService = {
  findOne: vi.fn(),
  updateCreatorProfile: vi.fn(),
  updateStatus: vi.fn(),
};

const mockLogger = createMockLogger();

function makeService() {
  return new CreatorScraperService(
    mockApifyService as unknown as ApifyService,
    mockTwitterService as unknown as TwitterService,
    mockContentIntelligenceService as unknown as ContentIntelligenceService,
    mockLogger,
  );
}

const creatorId = 'test-object-id';
const organizationId = 'org-1';

function makeCreator(platform: ContentIntelligencePlatform) {
  return {
    id: creatorId,
    handle: 'testuser',
    isDeleted: false,
    platform,
    scrapeConfig: { maxPosts: 50 },
  };
}

describe('CreatorScraperService.calculateAggregateMetrics', () => {
  let service: CreatorScraperService;

  beforeEach(() => {
    service = makeService();
  });

  it('returns zeroed metrics for empty array', () => {
    const result = service.calculateAggregateMetrics([]);
    expect(result).toEqual({
      avgComments: 0,
      avgEngagementRate: 0,
      avgLikes: 0,
      avgShares: 0,
      avgViralScore: 0,
      bestPostingTimes: [],
      postFrequency: 0,
      topHashtags: [],
    });
  });

  it('calculates averages correctly for single post', () => {
    const post: ScrapedPost = {
      comments: 20,
      engagementRate: 13.0,
      hashtags: ['ai', 'tech'],
      id: '1',
      likes: 100,
      publishedAt: new Date('2024-01-15T10:00:00Z'),
      shares: 10,
      text: 'Hello world',
      views: 1000,
    };

    const result = service.calculateAggregateMetrics([post]);
    expect(result.avgLikes).toBe(100);
    expect(result.avgComments).toBe(20);
    expect(result.avgShares).toBe(10);
    expect(result.avgEngagementRate).toBe(13.0);
    expect(result.topHashtags).toEqual(['ai', 'tech']);
  });

  it('calculates averages across multiple posts', () => {
    const posts: ScrapedPost[] = [
      {
        comments: 10,
        engagementRate: 11.5,
        hashtags: ['ai'],
        id: '1',
        likes: 100,
        publishedAt: new Date('2024-01-01T09:00:00Z'),
        shares: 5,
        text: 'Post 1',
        views: 1000,
      },
      {
        comments: 20,
        engagementRate: 11.5,
        hashtags: ['ai', 'marketing'],
        id: '2',
        likes: 200,
        publishedAt: new Date('2024-01-08T09:00:00Z'),
        shares: 10,
        text: 'Post 2',
        views: 2000,
      },
    ];

    const result = service.calculateAggregateMetrics(posts);
    expect(result.avgLikes).toBe(150);
    expect(result.avgComments).toBe(15);
    expect(result.avgShares).toBe(8); // Math.round(15/2)
    expect(result.avgEngagementRate).toBe(11.5);
  });

  it('ranks hashtags by frequency', () => {
    const posts: ScrapedPost[] = [
      {
        comments: 0,
        engagementRate: 10,
        hashtags: ['ai', 'tech'],
        id: '1',
        likes: 1,
        publishedAt: new Date(),
        shares: 0,
        text: 'a',
        views: 10,
      },
      {
        comments: 0,
        engagementRate: 10,
        hashtags: ['ai', 'startup'],
        id: '2',
        likes: 1,
        publishedAt: new Date(),
        shares: 0,
        text: 'b',
        views: 10,
      },
      {
        comments: 0,
        engagementRate: 10,
        hashtags: ['tech'],
        id: '3',
        likes: 1,
        publishedAt: new Date(),
        shares: 0,
        text: 'c',
        views: 10,
      },
    ];

    const result = service.calculateAggregateMetrics(posts);
    expect(result.topHashtags[0]).toBe('ai');
    expect(result.topHashtags[1]).toBe('tech');
    expect(result.topHashtags).toContain('startup');
  });

  it('limits topHashtags to 10', () => {
    const hashtags = Array.from({ length: 15 }, (_, i) => `tag${i}`);
    const posts: ScrapedPost[] = [
      {
        comments: 0,
        engagementRate: 10,
        hashtags,
        id: '1',
        likes: 1,
        publishedAt: new Date(),
        shares: 0,
        text: 'a',
        views: 10,
      },
    ];

    const result = service.calculateAggregateMetrics(posts);
    expect(result.topHashtags.length).toBeLessThanOrEqual(10);
  });

  it('computes avgViralScore from top 10% performers', () => {
    const posts: ScrapedPost[] = Array.from({ length: 10 }, (_, i) => ({
      comments: 0,
      engagementRate: i * 2.5,
      hashtags: [],
      id: String(i),
      likes: i * 100,
      publishedAt: new Date(),
      shares: 0,
      text: 'test',
      views: 1000,
    }));

    const result = service.calculateAggregateMetrics(posts);
    // top 10% of 10 posts = 1 post, the one with highest engagement (22.5)
    expect(result.avgViralScore).toBe(22.5);
  });

  it('calculates post frequency in posts per week', () => {
    const posts: ScrapedPost[] = [
      {
        comments: 0,
        engagementRate: 0,
        hashtags: [],
        id: '1',
        likes: 0,
        publishedAt: new Date('2024-01-01T00:00:00Z'),
        shares: 0,
        text: 'a',
        views: 0,
      },
      {
        comments: 0,
        engagementRate: 0,
        hashtags: [],
        id: '2',
        likes: 0,
        publishedAt: new Date('2024-01-08T00:00:00Z'),
        shares: 0,
        text: 'b',
        views: 0,
      },
    ];

    const result = service.calculateAggregateMetrics(posts);
    // 2 posts over 1 week = 2 posts/week
    expect(result.postFrequency).toBe(2);
  });

  it('identifies best posting times by hour', () => {
    const posts: ScrapedPost[] = [
      {
        comments: 0,
        engagementRate: 0,
        hashtags: [],
        id: '1',
        likes: 0,
        publishedAt: new Date('2024-01-01T09:00:00Z'),
        shares: 0,
        text: 'a',
        views: 0,
      },
      {
        comments: 0,
        engagementRate: 0,
        hashtags: [],
        id: '2',
        likes: 0,
        publishedAt: new Date('2024-01-02T09:00:00Z'),
        shares: 0,
        text: 'b',
        views: 0,
      },
      {
        comments: 0,
        engagementRate: 0,
        hashtags: [],
        id: '3',
        likes: 0,
        publishedAt: new Date('2024-01-03T14:00:00Z'),
        shares: 0,
        text: 'c',
        views: 0,
      },
    ];

    const result = service.calculateAggregateMetrics(posts);
    const expectedHour = new Date('2024-01-01T09:00:00Z')
      .getHours()
      .toString()
      .padStart(2, '0');
    expect(result.bestPostingTimes[0]).toBe(`${expectedHour}:00`);
  });
});

// scrapeCreator

describe('CreatorScraperService.scrapeCreator', () => {
  let service: CreatorScraperService;

  beforeEach(() => {
    service = makeService();
    vi.clearAllMocks();
  });

  it('returns null when creator not found', async () => {
    mockContentIntelligenceService.findOne.mockResolvedValue(null);

    const result = await service.scrapeCreator(creatorId, organizationId);
    expect(result).toBeNull();
    expect(mockLogger.error).toHaveBeenCalled();
  });

  it('handles unsupported platform and returns null', async () => {
    mockContentIntelligenceService.findOne.mockResolvedValue({
      ...makeCreator('youtube' as ContentIntelligencePlatform),
    });
    mockContentIntelligenceService.updateStatus.mockResolvedValue(undefined);

    const result = await service.scrapeCreator(creatorId, organizationId);
    expect(result).toBeNull();
    expect(mockContentIntelligenceService.updateStatus).toHaveBeenCalledWith(
      creatorId,
      organizationId,
      CreatorAnalysisStatus.FAILED,
      expect.stringContaining('Unsupported platform'),
    );
  });

  it('reads X creators through the official API and maps profile and posts', async () => {
    mockContentIntelligenceService.findOne.mockResolvedValue(
      makeCreator(ContentIntelligencePlatform.TWITTER),
    );
    mockContentIntelligenceService.updateStatus.mockResolvedValue(undefined);
    mockContentIntelligenceService.updateCreatorProfile.mockResolvedValue(
      undefined,
    );
    mockTwitterService.getUserByUsername.mockResolvedValue({
      description: 'Shipping daily',
      followersCount: 4200,
      followingCount: 310,
      id: 'u-1',
      name: 'Test User',
      profileImageUrl: 'https://img.com/avatar.jpg',
      username: 'testuser',
    });
    mockTwitterService.getUserTimelineByUsername.mockResolvedValue([
      {
        createdAt: new Date('2024-01-15T10:00:00Z'),
        id: 'tw-1',
        isRetweet: false,
        inReplyToId: null,
        metrics: { comments: 5, likes: 100, shares: 15 },
        text: 'Launch day #buildinpublic',
      },
    ]);

    const result = await service.scrapeCreator(creatorId, organizationId);

    expect(result?.profile).toEqual({
      avatarUrl: 'https://img.com/avatar.jpg',
      bio: 'Shipping daily',
      displayName: 'Test User',
      followerCount: 4200,
      followingCount: 310,
      handle: 'testuser',
    });
    expect(result?.posts).toEqual([
      {
        comments: 5,
        engagementRate: 12,
        hashtags: ['buildinpublic'],
        id: 'tw-1',
        likes: 100,
        publishedAt: new Date('2024-01-15T10:00:00Z'),
        shares: 15,
        text: 'Launch day #buildinpublic',
        url: 'https://twitter.com/testuser/status/tw-1',
        views: 1000,
      },
    ]);
    expect(mockApifyService.runActor).not.toHaveBeenCalled();
  });

  it('keeps only maxPosts X posts even though X returns at least five per request', async () => {
    mockTwitterService.getUserByUsername.mockResolvedValue(null);
    mockTwitterService.getUserTimelineByUsername.mockResolvedValue(
      ['tw-1', 'tw-2', 'tw-3'].map((id) => ({
        createdAt: new Date('2024-01-15T10:00:00Z'),
        id,
        inReplyToId: null,
        isRetweet: false,
        metrics: { comments: 0, likes: 1, shares: 0 },
        text: id,
      })),
    );

    const result = await service.scrapeByPlatform(
      ContentIntelligencePlatform.TWITTER,
      'testuser',
      1,
    );

    expect(result.posts.map((post) => post.id)).toEqual(['tw-1']);
    expect(mockTwitterService.getUserTimelineByUsername).toHaveBeenCalledWith(
      'testuser',
      { maxResults: 1 },
    );
  });

  it('calls apify with correct actor for LinkedIn and returns mapped posts', async () => {
    mockContentIntelligenceService.findOne.mockResolvedValue(
      makeCreator(ContentIntelligencePlatform.LINKEDIN),
    );
    mockContentIntelligenceService.updateStatus.mockResolvedValue(undefined);
    mockContentIntelligenceService.updateCreatorProfile.mockResolvedValue(
      undefined,
    );

    mockApifyService.runActor.mockResolvedValue([
      {
        connectionsCount: 1000,
        followersCount: 5000,
        fullName: 'John Doe',
        headline: 'Engineer',
        posts: [
          {
            commentCount: 20,
            impressionCount: 2000,
            postedAt: '2024-01-15T10:00:00Z',
            postUrl: 'https://linkedin.com/post/1',
            reactionCount: 100,
            shareCount: 10,
            text: 'Hello LinkedIn #tech',
          },
        ],
        profilePicture: 'https://img.com/pic.jpg',
      },
    ]);

    const result = await service.scrapeCreator(creatorId, organizationId);
    expect(result).not.toBeNull();
    expect(result?.profile.displayName).toBe('John Doe');
    expect(result?.profile.followerCount).toBe(5000);
    expect(result?.posts).toHaveLength(1);
    expect(result?.posts[0].text).toBe('Hello LinkedIn #tech');
    expect(result?.posts[0].hashtags).toEqual(['tech']);
    expect(result?.posts[0].likes).toBe(100);
    expect(result?.posts[0].engagementRate).toBeGreaterThan(0);

    expect(mockApifyService.runActor).toHaveBeenCalledWith(
      'curious_coder/linkedin-profile-scraper',
      expect.objectContaining({ maxPosts: 50 }),
    );
    expect(mockContentIntelligenceService.updateStatus).toHaveBeenCalledWith(
      creatorId,
      organizationId,
      CreatorAnalysisStatus.ANALYZING,
    );
  });

  it('maps TikTok data correctly', async () => {
    mockContentIntelligenceService.findOne.mockResolvedValue(
      makeCreator(ContentIntelligencePlatform.TIKTOK),
    );
    mockContentIntelligenceService.updateStatus.mockResolvedValue(undefined);
    mockContentIntelligenceService.updateCreatorProfile.mockResolvedValue(
      undefined,
    );

    mockApifyService.runActor.mockResolvedValue([
      {
        authorMeta: {
          avatar: 'https://img.com/av.jpg',
          fans: 10000,
          following: 500,
          nickName: 'TikToker',
          signature: 'bio',
        },
        commentCount: 50,
        createTime: 1705312800,
        diggCount: 500,
        hashtags: [{ name: 'dance' }],
        id: 'vid1',
        playCount: 10000,
        shareCount: 30,
        text: 'Cool video #dance',
        webVideoUrl: 'https://tiktok.com/vid/1',
      },
    ]);

    const result = await service.scrapeCreator(creatorId, organizationId);
    expect(result?.profile.displayName).toBe('TikToker');
    expect(result?.posts[0].likes).toBe(500);
    expect(result?.posts[0].views).toBe(10000);
    expect(result?.posts[0].hashtags).toEqual(['dance']);
  });

  it('updates status to FAILED when the X API call throws', async () => {
    mockContentIntelligenceService.findOne.mockResolvedValue(
      makeCreator(ContentIntelligencePlatform.TWITTER),
    );
    mockContentIntelligenceService.updateStatus.mockResolvedValue(undefined);

    mockTwitterService.getUserByUsername.mockRejectedValue(
      new Error('X API down'),
    );
    mockTwitterService.getUserTimelineByUsername.mockResolvedValue([]);

    const result = await service.scrapeCreator(creatorId, organizationId);
    expect(result).toBeNull();
    expect(mockContentIntelligenceService.updateStatus).toHaveBeenCalledWith(
      creatorId,
      organizationId,
      CreatorAnalysisStatus.FAILED,
      'X API down',
    );
  });

  it('reads the Instagram profile and its posts, without error rows or hidden likes', async () => {
    mockApifyService.runActor.mockImplementation(
      async (_actor: string, input: { resultsType: string }) =>
        input.resultsType === 'details'
          ? [{ biography: 'Bio', followersCount: 900, followsCount: 12 }]
          : [
              { id: 'p1', likesCount: -1, videoPlayCount: 400 },
              { error: 'no_items' },
            ],
    );

    const { posts, profile } = await service.scrapeByPlatform(
      ContentIntelligencePlatform.INSTAGRAM,
      'creator',
      5,
    );

    expect(profile).toMatchObject({
      bio: 'Bio',
      followerCount: 900,
      followingCount: 12,
    });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ id: 'p1', likes: 0, views: 400 });
  });

  it('computes LinkedIn engagement rate from impressions', async () => {
    mockContentIntelligenceService.findOne.mockResolvedValue(
      makeCreator(ContentIntelligencePlatform.LINKEDIN),
    );
    mockContentIntelligenceService.updateStatus.mockResolvedValue(undefined);
    mockContentIntelligenceService.updateCreatorProfile.mockResolvedValue(
      undefined,
    );

    mockApifyService.runActor.mockResolvedValue([
      {
        followersCount: 1000,
        fullName: 'Jane',
        posts: [
          {
            commentCount: 10,
            impressionCount: 1000,
            postUrl: 'url',
            reactionCount: 50,
            shareCount: 5,
            text: 'post',
          },
        ],
      },
    ]);

    const result = await service.scrapeCreator(creatorId, organizationId);
    // (50+10+5)/1000 * 100 = 6.5
    expect(result?.posts[0].engagementRate).toBe(6.5);
  });

  it('falls back to likes*20 when impressionCount missing for LinkedIn', async () => {
    mockContentIntelligenceService.findOne.mockResolvedValue(
      makeCreator(ContentIntelligencePlatform.LINKEDIN),
    );
    mockContentIntelligenceService.updateStatus.mockResolvedValue(undefined);
    mockContentIntelligenceService.updateCreatorProfile.mockResolvedValue(
      undefined,
    );

    mockApifyService.runActor.mockResolvedValue([
      {
        followersCount: 1000,
        fullName: 'Jane',
        posts: [
          {
            postUrl: 'url',
            reactionCount: 100,
            text: 'post',
            // no impressionCount
          },
        ],
      },
    ]);

    const result = await service.scrapeCreator(creatorId, organizationId);
    const post = result?.posts[0];
    // views = likes * 20 = 2000; engagement = 100/2000 * 100 = 5
    expect(post?.views).toBe(2000);
    expect(post?.engagementRate).toBe(5);
  });
});

// extractHashtags (via scrapeCreator output)

describe('CreatorScraperService hashtag extraction', () => {
  let service: CreatorScraperService;

  beforeEach(() => {
    service = makeService();
    vi.clearAllMocks();
  });

  it('extracts hashtags from text with # symbols', () => {
    mockContentIntelligenceService.findOne.mockResolvedValue(
      makeCreator(ContentIntelligencePlatform.LINKEDIN),
    );
    mockContentIntelligenceService.updateStatus.mockResolvedValue(undefined);
    mockContentIntelligenceService.updateCreatorProfile.mockResolvedValue(
      undefined,
    );

    mockApifyService.runActor.mockResolvedValue([
      {
        fullName: 'User',
        posts: [
          {
            impressionCount: 100,
            postUrl: 'url',
            reactionCount: 10,
            text: 'Check out #AI and #MachineLearning trends',
          },
        ],
      },
    ]);

    return service.scrapeCreator(creatorId, organizationId).then((result) => {
      expect(result?.posts[0].hashtags).toEqual(['AI', 'MachineLearning']);
    });
  });

  it('returns empty array when no hashtags', () => {
    mockContentIntelligenceService.findOne.mockResolvedValue(
      makeCreator(ContentIntelligencePlatform.LINKEDIN),
    );
    mockContentIntelligenceService.updateStatus.mockResolvedValue(undefined);
    mockContentIntelligenceService.updateCreatorProfile.mockResolvedValue(
      undefined,
    );

    mockApifyService.runActor.mockResolvedValue([
      {
        fullName: 'User',
        posts: [
          {
            impressionCount: 100,
            postUrl: 'url',
            reactionCount: 10,
            text: 'Just a normal post without hashtags',
          },
        ],
      },
    ]);

    return service.scrapeCreator(creatorId, organizationId).then((result) => {
      expect(result?.posts[0].hashtags).toEqual([]);
    });
  });
});
