import { ApifyBaseService } from '@api/services/integrations/apify/services/modules/apify-base.service';
import { ApifyInstagramService } from '@api/services/integrations/apify/services/modules/apify-instagram.service';
import { ResearchCollectionRunner } from '@api/services/research-access/research-collection-runner.service';
import { Test, TestingModule } from '@nestjs/testing';

describe('ApifyInstagramService', () => {
  const researchRunner = { run: vi.fn() };
  let service: ApifyInstagramService;
  let baseService: {
    ACTORS: Record<string, string>;
    calculateEngagementMetrics: ReturnType<typeof vi.fn>;
    calculateGrowthRate: ReturnType<typeof vi.fn>;
    calculateViralityScore: ReturnType<typeof vi.fn>;
    getApiToken: ReturnType<typeof vi.fn>;
    logFailure: ReturnType<typeof vi.fn>;
    loggerService: {
      error: ReturnType<typeof vi.fn>;
      log: ReturnType<typeof vi.fn>;
    };
    readSharedRun: ReturnType<typeof vi.fn>;
    runActor: ReturnType<typeof vi.fn>;
    shareRun: ReturnType<typeof vi.fn>;
  };

  const mockPost = {
    caption: 'Check out this content #trending #reels',
    commentsCount: 50,
    hashtags: ['trending', 'reels'],
    id: 'post-1',
    displayUrl: 'https://instagram.com/img.jpg',
    likesCount: 1000,
    ownerUsername: 'creator1',
    timestamp: '2024-01-15T10:00:00Z',
    videoUrl: 'https://instagram.com/video.mp4',
    videoPlayCount: 50000,
  };

  const mockComment = {
    id: 'comment-1',
    likesCount: 10,
    owner: { id: 'user-1' },
    ownerProfilePicUrl: 'https://avatar.jpg',
    ownerUsername: 'commenter1',
    repliesCount: 3,
    text: 'Amazing content!',
    timestamp: '2024-01-16T10:00:00Z',
  };

  beforeEach(async () => {
    baseService = {
      ACTORS: {
        INSTAGRAM_COMMENT_SCRAPER: 'apify/instagram-comment-scraper',
        INSTAGRAM_HASHTAG: 'apify/instagram-hashtag-scraper',
        INSTAGRAM_SCRAPER: 'apify/instagram-scraper',
      },
      getApiToken: vi.fn().mockReturnValue('test-token'),
      readSharedRun: vi.fn().mockResolvedValue(null),
      shareRun: vi.fn((_key: string, scrape: () => Promise<unknown[]>) =>
        scrape(),
      ),
      calculateEngagementMetrics: vi.fn().mockReturnValue({
        engagementRate: 2.1,
        velocity: 2083,
        viralScore: 55,
      }),
      calculateGrowthRate: vi.fn().mockReturnValue(65),
      calculateViralityScore: vi.fn().mockReturnValue(70),
      logFailure: vi.fn(),
      loggerService: { error: vi.fn(), log: vi.fn() },
      runActor: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApifyInstagramService,
        { provide: ApifyBaseService, useValue: baseService },
        { provide: ResearchCollectionRunner, useValue: researchRunner },
      ],
    }).compile();

    service = module.get<ApifyInstagramService>(ApifyInstagramService);
  });

  afterEach(() => vi.clearAllMocks());

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('getInstagramTrends aggregates non-seed post hashtags into trends', async () => {
    baseService.runActor.mockResolvedValue([
      {
        ...mockPost,
        hashtags: ['viral', 'reels', 'aiart', 'design'],
        url: 'https://instagram.com/p/1',
      },
      {
        ...mockPost,
        hashtags: ['#Trending', '#AIArt', '#explorepage'],
        id: 'post-2',
        url: 'https://instagram.com/p/2',
      },
    ]);
    const result = await service.getInstagramTrends({ limit: 5 });
    expect(result.map((trend) => trend.topic)).toEqual(['aiart', 'design']);
    expect(result[0]).toMatchObject({
      mentions: 2,
      metadata: {
        engagement: 2100,
        hashtags: ['aiart'],
        postCount: 2,
        trendType: 'hashtag',
        urls: ['https://instagram.com/p/1', 'https://instagram.com/p/2'],
      },
      platform: 'instagram',
    });
    expect(baseService.calculateViralityScore).toHaveBeenCalledWith(
      100000,
      2100,
    );
    expect(baseService.runActor).toHaveBeenCalledWith(
      'apify/instagram-hashtag-scraper',
      expect.objectContaining({
        hashtags: ['viral', 'reels', 'trending', 'explorepage'],
        resultsLimit: 5,
      }),
    );
  });

  it('getInstagramTrends drops seed and generic discovery spam hashtags', async () => {
    baseService.runActor.mockResolvedValue([
      {
        ...mockPost,
        hashtags: ['viral', 'reels', 'trending', 'explorepage', 'fyp'],
        id: 'post-spam-only',
      },
      {
        ...mockPost,
        hashtags: ['viral', 'instagood', 'creatorworkflow'],
        id: 'post-real',
      },
    ]);

    const result = await service.getInstagramTrends({ limit: 5 });

    expect(result.map((trend) => trend.topic)).toEqual(['creatorworkflow']);
  });

  it('getHeldHashtagPosts returns only held posts that carry the hashtag, without a run', async () => {
    baseService.readSharedRun.mockResolvedValue([
      { ...mockPost, hashtags: ['Viral', 'reels'], id: 'held-1' },
      { ...mockPost, hashtags: ['#viral'], id: 'held-2' },
      { ...mockPost, hashtags: ['other'], id: 'held-3' },
    ]);

    const result = await service.getHeldHashtagPosts('#viral', 5);

    expect(result.map((post) => post.id)).toEqual(['held-1', 'held-2']);
    expect(baseService.runActor).not.toHaveBeenCalled();
  });

  it('getHeldHashtagPosts is empty when nothing is held', async () => {
    baseService.readSharedRun.mockResolvedValue(null);

    await expect(service.getHeldHashtagPosts('viral', 5)).resolves.toEqual([]);
  });

  it('getInstagramTrends skips posts with no hashtag instead of emitting an empty topic', async () => {
    baseService.runActor.mockResolvedValue([
      { ...mockPost, hashtags: undefined, id: 'post-no-tags' },
      { ...mockPost, hashtags: [], id: 'post-empty-tags' },
      { ...mockPost, hashtags: ['#', '  '], id: 'post-blank-tags' },
      { ...mockPost, hashtags: ['fitness'], id: 'post-tagged' },
    ]);

    const result = await service.getInstagramTrends({ limit: 5 });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ mentions: 1, topic: 'fitness' });
    expect(result.every((trend) => trend.topic)).toBe(true);
  });

  it('getInstagramTrends caps total output to the requested limit', async () => {
    baseService.runActor.mockResolvedValue([
      { ...mockPost, hashtags: ['seed-1'], id: 'post-1' },
      { ...mockPost, hashtags: ['seed-2', 'seed-3'], id: 'post-2' },
      { ...mockPost, hashtags: ['seed-2', 'seed-3'], id: 'post-3' },
      { ...mockPost, hashtags: ['seed-2'], id: 'post-4' },
    ]);

    const result = await service.getInstagramTrends({ limit: 2 });

    expect(result).toHaveLength(2);
    expect(result.map((item) => item.topic)).toEqual(['seed-2', 'seed-3']);
  });

  it('getInstagramTrends rethrows provider failures', async () => {
    baseService.runActor.mockRejectedValue(new Error('API error'));
    await expect(service.getInstagramTrends()).rejects.toThrow('API error');
  });

  it('getInstagramPostComments normalizes comments', async () => {
    baseService.runActor.mockResolvedValue([mockComment]);
    const result = await service.getInstagramPostComments(
      'https://instagram.com/p/ABC123',
      { limit: 20 },
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      authorId: 'user-1',
      authorUsername: 'commenter1',
      id: 'comment-1',
      text: 'Amazing content!',
    });
    expect(result[0]).toHaveProperty('metrics.likes', 10);
    expect(result[0]).toHaveProperty('metrics.replies', 3);
  });

  it('getInstagramPostComments returns empty on error', async () => {
    baseService.runActor.mockRejectedValue(new Error('fail'));
    const result = await service.getInstagramPostComments('url');
    expect(result).toEqual([]);
  });

  it('getInstagramUserPosts returns raw posts', async () => {
    baseService.runActor.mockResolvedValue([mockPost]);
    const result = await service.getInstagramUserPosts('creator1', {
      limit: 10,
    });
    expect(result).toEqual([mockPost]);
    expect(baseService.runActor).toHaveBeenCalledWith(
      'apify/instagram-scraper',
      {
        directUrls: ['https://www.instagram.com/creator1/'],
        resultsLimit: 10,
        resultsType: 'posts',
      },
    );
  });

  it('drops the error row of an empty read and a hidden like count', async () => {
    baseService.runActor.mockResolvedValue([
      { error: 'no_items', errorDescription: 'Empty or private data' },
      { ...mockPost, likesCount: -1 },
    ]);
    const posts = await service.getInstagramUserPosts('creator1');
    expect(posts).toEqual([{ ...mockPost, likesCount: undefined }]);
  });

  it('getInstagramUserPosts throws when Apify token is missing', async () => {
    baseService.getApiToken.mockReturnValue(null);
    await expect(service.getInstagramUserPosts('user')).rejects.toThrow(
      /APIFY_API_TOKEN/,
    );
  });

  it('getInstagramUserPosts rethrows actor failures', async () => {
    baseService.runActor.mockRejectedValue(new Error('fail'));
    await expect(service.getInstagramUserPosts('user')).rejects.toThrow('fail');
  });

  it('scores trend virality from the play count the scraper returns', async () => {
    baseService.runActor.mockResolvedValue([
      { ...mockPost, hashtags: ['fitness'], videoPlayCount: 1234 },
    ]);
    await service.getInstagramTrends({ limit: 1 });
    expect(baseService.calculateViralityScore).toHaveBeenCalledWith(1234, 1050);
  });

  it('reads mentions from the tagged posts of the profile, not from a hashtag', async () => {
    baseService.runActor.mockResolvedValue([mockPost]);
    await expect(
      service.getInstagramMentions('@brand', { limit: 30 }),
    ).resolves.toEqual([mockPost]);
    expect(baseService.runActor).toHaveBeenCalledWith(
      'apify/instagram-scraper',
      {
        directUrls: ['https://www.instagram.com/brand/'],
        onlyPostsNewerThan: '7 days',
        resultsLimit: 30,
        resultsType: 'mentions',
      },
    );
  });

  it('searchInstagramByHashtag strips # prefix', async () => {
    baseService.runActor.mockResolvedValue([mockPost]);
    const result = await service.searchInstagramByHashtag('#viral', {
      limit: 25,
    });
    expect(result).toEqual([mockPost]);
    expect(baseService.runActor).toHaveBeenCalledWith(
      'apify/instagram-hashtag-scraper',
      expect.objectContaining({ hashtags: ['viral'], resultsLimit: 25 }),
    );
  });

  it('searchInstagramByHashtag returns empty on error', async () => {
    baseService.runActor.mockRejectedValue(new Error('fail'));
    const result = await service.searchInstagramByHashtag('hashtag');
    expect(result).toEqual([]);
  });

  it('governs hosted timelines before legacy token admission with unchanged input', async () => {
    baseService.getApiToken.mockReturnValue(null);
    researchRunner.run.mockResolvedValue([]);
    await expect(
      service.getInstagramUserPosts(
        'creator',
        { limit: 7 },
        { organizationId: 'org-1', origin: 'social-source' },
      ),
    ).resolves.toEqual([]);
    expect(researchRunner.run).toHaveBeenCalledWith(
      'org-1',
      baseService.ACTORS.INSTAGRAM_SCRAPER,
      {
        directUrls: ['https://www.instagram.com/creator/'],
        resultsLimit: 7,
        resultsType: 'posts',
      },
      { tokenMode: 'hosted-only', requestScope: 'social-source-hosted' },
    );
    expect(baseService.runActor).not.toHaveBeenCalled();
    expect(baseService.getApiToken).not.toHaveBeenCalled();
  });
  it('governs single posts with the existing actor input', async () => {
    researchRunner.run.mockResolvedValue([{ id: '123' }]);
    baseService.getApiToken.mockReturnValue(null);
    await expect(
      service.getInstagramPostByUrl('https://instagram.com/p/123', {
        organizationId: 'org-1',
        origin: 'social-source',
      }),
    ).resolves.toMatchObject({ id: '123' });
    expect(researchRunner.run).toHaveBeenCalledWith(
      'org-1',
      baseService.ACTORS.INSTAGRAM_SCRAPER,
      expect.any(Object),
      { tokenMode: 'hosted-only', requestScope: 'social-source-hosted' },
    );
    expect(baseService.runActor).not.toHaveBeenCalled();
  });
});
