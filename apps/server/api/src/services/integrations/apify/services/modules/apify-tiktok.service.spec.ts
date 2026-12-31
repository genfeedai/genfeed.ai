import { ResearchCollectionRunner } from '@api/services/research-access/research-collection-runner.service';
import { Test, type TestingModule } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  ApifyTikTokComment,
  ApifyTikTokVideo,
} from '../../interfaces/apify.interfaces';
import { ApifyBaseService } from './apify-base.service';
import { ApifyTikTokService } from './apify-tiktok.service';

vi.mock('./apify-base.service');

const makeTikTokVideo = (
  overrides: Partial<ApifyTikTokVideo> = {},
): ApifyTikTokVideo =>
  ({
    authorMeta: { id: 'user1', name: 'testuser', nickName: 'Test User' },
    commentCount: 200,
    createTime: Math.floor(Date.now() / 1000),
    diggCount: 5000,
    hashtags: [{ name: 'viral' }, { name: 'fyp' }],
    id: 'video123',
    musicMeta: { musicId: 'sound1', musicName: 'Trending Sound' },
    playCount: 100000,
    shareCount: 1000,
    text: 'Check this out! #viral',
    videoMeta: { duration: 30 },
    webVideoUrl: 'https://tiktok.com/@testuser/video/123',
    ...overrides,
  }) as ApifyTikTokVideo;

const makeTikTokComment = (
  overrides: Partial<ApifyTikTokComment> = {},
): ApifyTikTokComment =>
  ({
    avatarThumbnail: 'https://p16.tiktokcdn.com/avatar.jpg',
    cid: 'comment1',
    createTimeISO: '2026-12-30T10:00:00.000Z',
    diggCount: 50,
    replyCommentTotal: 3,
    text: 'Great video!',
    uid: 'user2',
    uniqueId: 'commenter123',
    videoWebUrl: 'https://www.tiktok.com/@testuser/video/7301',
    ...overrides,
  }) as ApifyTikTokComment;

describe('ApifyTikTokService', () => {
  const researchRunner = { run: vi.fn() };
  let service: ApifyTikTokService;

  const mockBaseService = {
    ACTORS: {
      TIKTOK_COMMENT_SCRAPER: 'clockworks/tiktok-comments-scraper',
      TIKTOK_SCRAPER: 'clockworks/tiktok-scraper',
    },
    calculateEngagementMetrics: vi.fn().mockReturnValue({
      engagementRate: 0.06,
      velocity: 15,
      viralScore: 90,
    }),
    calculateGrowthRate: vi.fn().mockReturnValue(20),
    calculateViralityScore: vi.fn().mockReturnValue(85),
    getApiToken: vi.fn().mockReturnValue('test-token'),
    logFailure: vi.fn(),
    loggerService: {
      error: vi.fn(),
    },
    runActor: vi.fn(),
    shareRun: vi.fn((_key: string, scrape: () => Promise<unknown[]>) =>
      scrape(),
    ),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    // `clearAllMocks` drops recorded calls but keeps implementations, so the
    // missing-token test's `mockReturnValue(null)` otherwise leaks into every
    // test that runs after it. Re-arm the happy-path token each time.
    mockBaseService.getApiToken.mockReturnValue('test-token');

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        { provide: ResearchCollectionRunner, useValue: researchRunner },
        ApifyTikTokService,
        {
          provide: ApifyBaseService,
          useValue: mockBaseService,
        },
      ],
    }).compile();

    service = module.get<ApifyTikTokService>(ApifyTikTokService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('retains actual music playback, cover, author and example videos while counting unique observations', async () => {
    const video = makeTikTokVideo({
      musicMeta: {
        musicId: 'sound1',
        musicName: 'Sound',
        playUrl: 'https://cdn.example.com/sound.mp3',
        coverMediumUrl: 'https://cdn.example.com/cover.jpg',
        musicAuthor: 'Artist',
        duration: 12,
      },
      videoMeta: { coverUrl: 'https://cdn.example.com/video.jpg' },
    });
    mockBaseService.runActor.mockResolvedValue([video, video]);
    const sounds = await service.getTikTokSounds(2);
    expect(sounds[0]).toMatchObject({
      soundId: 'sound1',
      playUrl: 'https://cdn.example.com/sound.mp3',
      coverUrl: 'https://cdn.example.com/cover.jpg',
      authorName: 'Artist',
      duration: 12,
      usageCount: 1,
      usageCountScope: 'observed',
      growthRate: 0,
    });
    expect(sounds[0].examples).toHaveLength(1);
    expect(sounds[0].examples?.[0]).toMatchObject({
      externalId: 'video123',
      videoUrl: video.webVideoUrl,
      thumbnailUrl: 'https://cdn.example.com/video.jpg',
    });
  });

  describe('getTikTokVideos()', () => {
    it('should return normalized video data', async () => {
      mockBaseService.runActor.mockResolvedValue([makeTikTokVideo()]);

      const result = await service.getTikTokVideos();

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        commentCount: 200,
        creatorHandle: 'testuser',
        externalId: 'video123',
        likeCount: 5000,
        platform: 'tiktok',
        shareCount: 1000,
        soundId: 'sound1',
        soundName: 'Trending Sound',
        viewCount: 100000,
      });
    });

    it('decodes escaped emoji in the caption and cuts hook and title by character', async () => {
      const lead = 'a'.repeat(49);
      mockBaseService.runActor.mockResolvedValue([
        makeTikTokVideo({ text: `${lead}\\ud83d\\udd25 more` }),
      ]);

      const [video] = await service.getTikTokVideos();

      expect(video).toMatchObject({
        description: `${lead}🔥 more`,
        hook: `${lead}🔥`,
        title: `${lead}🔥 more`,
      });
    });

    it('pulls eight videos per tag whatever limit is asked for', async () => {
      mockBaseService.runActor.mockResolvedValue([]);

      await service.getTikTokVideos(10);

      expect(mockBaseService.runActor).toHaveBeenCalledWith(
        'clockworks/tiktok-scraper',
        expect.objectContaining({
          oldestPostDateUnified: '30 days',
          resultsPerPage: 8,
        }),
      );
    });

    it('drops stale videos published more than 30 days ago', async () => {
      const staleCreateTime = Math.floor(
        new Date('2023-01-15T00:00:00Z').getTime() / 1000,
      );
      mockBaseService.runActor.mockResolvedValue([
        makeTikTokVideo({
          createTime: staleCreateTime,
          id: 'stale-2023',
          playCount: 99_000_000,
        }),
        makeTikTokVideo({ id: 'fresh-now', playCount: 50_000 }),
      ]);

      const result = await service.getTikTokVideos(10);

      expect(result.map((video) => video.externalId)).toEqual(['fresh-now']);
    });

    it('returns the most viewed videos up to the limit', async () => {
      mockBaseService.runActor.mockResolvedValue([
        makeTikTokVideo({ id: 'low', playCount: 10 }),
        makeTikTokVideo({ id: 'high', playCount: 900 }),
        makeTikTokVideo({ id: 'mid', playCount: 500 }),
      ]);

      const result = await service.getTikTokVideos(2);

      expect(result.map((video) => video.viewCount)).toEqual([900, 500]);
    });

    it('should extract hashtags from video', async () => {
      mockBaseService.runActor.mockResolvedValue([makeTikTokVideo()]);

      const result = await service.getTikTokVideos();

      expect(result[0].hashtags).toEqual(['viral', 'fyp']);
    });

    it('rethrows provider failures instead of returning an empty list', async () => {
      mockBaseService.runActor.mockRejectedValue(new Error('network error'));

      await expect(service.getTikTokVideos()).rejects.toThrow('network error');
      expect(mockBaseService.logFailure).toHaveBeenCalled();
    });

    it('should handle videos with missing authorMeta', async () => {
      const video = makeTikTokVideo({ authorMeta: undefined });
      mockBaseService.runActor.mockResolvedValue([video]);

      const result = await service.getTikTokVideos();

      expect(result[0].creatorHandle).toBe('unknown');
    });
  });

  describe('getTikTokSounds()', () => {
    it('should extract unique sounds from videos', async () => {
      const videos = [
        makeTikTokVideo({
          id: 'observed-1',
          musicMeta: { musicId: 's1', musicName: 'Sound 1' },
        }),
        makeTikTokVideo({
          id: 'observed-2',
          musicMeta: { musicId: 's2', musicName: 'Sound 2' },
        }),
        makeTikTokVideo({
          id: 'observed-3',
          musicMeta: { musicId: 's1', musicName: 'Sound 1' },
        }),
      ];
      mockBaseService.runActor.mockResolvedValue(videos);

      const result = await service.getTikTokSounds(10);

      expect(result).toHaveLength(2);
      // s1 appears twice so should have usageCount of 2
      const sound1 = result.find((s) => s.soundId === 's1');
      expect(sound1?.usageCount).toBe(2);
    });

    it('should sort sounds by usage count descending', async () => {
      const videos = [
        makeTikTokVideo({
          id: 'observed-4',
          musicMeta: { musicId: 's1', musicName: 'Sound 1' },
        }),
        makeTikTokVideo({
          id: 'observed-5',
          musicMeta: { musicId: 's2', musicName: 'Sound 2' },
        }),
        makeTikTokVideo({
          id: 'observed-6',
          musicMeta: { musicId: 's2', musicName: 'Sound 2' },
        }),
        makeTikTokVideo({
          id: 'observed-7',
          musicMeta: { musicId: 's2', musicName: 'Sound 2' },
        }),
      ];
      mockBaseService.runActor.mockResolvedValue(videos);

      const result = await service.getTikTokSounds(10);

      expect(result[0].soundId).toBe('s2');
      expect(result[0].usageCount).toBe(3);
    });

    it('rethrows provider failures instead of returning an empty list', async () => {
      mockBaseService.runActor.mockRejectedValue(new Error('timeout'));

      await expect(service.getTikTokSounds()).rejects.toThrow('timeout');
      expect(mockBaseService.logFailure).toHaveBeenCalled();
    });

    it('should limit results to requested count', async () => {
      const videos = Array.from({ length: 20 }, (_, i) =>
        makeTikTokVideo({
          id: `observed-${i}`,
          musicMeta: { musicId: `s${i}`, musicName: `Sound ${i}` },
        }),
      );
      mockBaseService.runActor.mockResolvedValue(videos);

      const result = await service.getTikTokSounds(5);

      expect(result.length).toBeLessThanOrEqual(5);
    });
  });

  describe('getTikTokVideoComments()', () => {
    it('should return normalized comments', async () => {
      const comments = [makeTikTokComment()];
      mockBaseService.runActor.mockResolvedValue(comments);

      const result = await service.getTikTokVideoComments(
        'https://tiktok.com/@user/video/123',
      );

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        authorUsername: 'commenter123',
        id: 'comment1',
        text: 'Great video!',
        videoId: '7301',
      });
    });

    it('should use the TIKTOK_COMMENT_SCRAPER actor', async () => {
      mockBaseService.runActor.mockResolvedValue([]);

      await service.getTikTokVideoComments(
        'https://tiktok.com/@user/video/123',
      );

      expect(mockBaseService.runActor).toHaveBeenCalledWith(
        'clockworks/tiktok-comments-scraper',
        expect.objectContaining({
          postURLs: ['https://tiktok.com/@user/video/123'],
        }),
      );
    });

    it('should default to limit 50', async () => {
      mockBaseService.runActor.mockResolvedValue([]);

      await service.getTikTokVideoComments(
        'https://tiktok.com/@user/video/123',
      );

      expect(mockBaseService.runActor).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ commentsPerPost: 50 }),
      );
    });

    it('should respect custom limit', async () => {
      mockBaseService.runActor.mockResolvedValue([]);

      await service.getTikTokVideoComments(
        'https://tiktok.com/@user/video/123',
        { limit: 10 },
      );

      expect(mockBaseService.runActor).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ commentsPerPost: 10 }),
      );
    });

    it('should return empty array on error', async () => {
      mockBaseService.runActor.mockRejectedValue(new Error('rate limited'));

      const result = await service.getTikTokVideoComments(
        'https://tiktok.com/@user/video/123',
      );

      expect(result).toEqual([]);
      expect(mockBaseService.logFailure).toHaveBeenCalled();
    });

    it('reads the author, date and video from the flat comment the scraper returns', async () => {
      mockBaseService.runActor.mockResolvedValue([makeTikTokComment()]);

      const [comment] = await service.getTikTokVideoComments(
        'https://www.tiktok.com/@testuser/video/7301',
      );

      expect(comment).toEqual({
        authorAvatarUrl: 'https://p16.tiktokcdn.com/avatar.jpg',
        authorId: 'user2',
        authorUsername: 'commenter123',
        createdAt: new Date('2026-12-30T10:00:00.000Z'),
        id: 'comment1',
        metrics: { likes: 50, replies: 3 },
        text: 'Great video!',
        videoId: '7301',
      });
    });

    it('should normalize comment metrics', async () => {
      const comment = makeTikTokComment({
        diggCount: 100,
        replyCommentTotal: 15,
      });
      mockBaseService.runActor.mockResolvedValue([comment]);

      const result = await service.getTikTokVideoComments(
        'https://tiktok.com/@user/video/123',
      );

      expect(result[0].metrics).toEqual({ likes: 100, replies: 15 });
    });
  });

  describe('getTikTokUserVideos()', () => {
    it('should query videos for the specified username', async () => {
      mockBaseService.runActor.mockResolvedValue([]);

      await service.getTikTokUserVideos('testcreator');

      expect(mockBaseService.runActor).toHaveBeenCalledWith(
        'clockworks/tiktok-scraper',
        expect.objectContaining({ profiles: ['testcreator'] }),
      );
    });

    it('should default to limit 20', async () => {
      mockBaseService.runActor.mockResolvedValue([]);

      await service.getTikTokUserVideos('testcreator');

      expect(mockBaseService.runActor).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ resultsPerPage: 20 }),
      );
    });

    it('should respect custom limit', async () => {
      mockBaseService.runActor.mockResolvedValue([]);

      await service.getTikTokUserVideos('testcreator', { limit: 5 });

      expect(mockBaseService.runActor).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ resultsPerPage: 5 }),
      );
    });

    it('should return raw videos', async () => {
      const videos = [makeTikTokVideo()];
      mockBaseService.runActor.mockResolvedValue(videos);

      const result = await service.getTikTokUserVideos('testcreator');

      expect(result).toEqual(videos);
    });

    it('should throw when Apify token is missing', async () => {
      mockBaseService.getApiToken.mockReturnValue(null);

      await expect(service.getTikTokUserVideos('nonexistent')).rejects.toThrow(
        /APIFY_API_TOKEN/,
      );
    });

    it('should rethrow actor failures', async () => {
      mockBaseService.runActor.mockRejectedValue(new Error('user not found'));

      await expect(service.getTikTokUserVideos('nonexistent')).rejects.toThrow(
        'user not found',
      );
      expect(mockBaseService.logFailure).toHaveBeenCalled();
    });
  });

  describe('searchTikTokByQueries()', () => {
    it('searches the Top results for the queries and tags each video with its query', async () => {
      mockBaseService.runActor.mockResolvedValue([
        makeTikTokVideo({ id: 'v1', searchQuery: 'ai influencers' }),
        makeTikTokVideo({ id: 'v2' }),
      ]);

      const result = await service.searchTikTokByQueries(
        ['ai influencers', ' ugc '],
        { limit: 30 },
      );

      expect(mockBaseService.runActor).toHaveBeenCalledWith(
        'clockworks/tiktok-scraper',
        {
          resultsPerPage: 15,
          searchQueries: ['ai influencers', 'ugc'],
          searchSection: '',
        },
      );
      expect(result.map((video) => video.nicheQuery)).toEqual([
        'ai influencers',
        'ai influencers',
      ]);
    });

    it('limits the search to the requested date range', async () => {
      mockBaseService.runActor.mockResolvedValue([makeTikTokVideo()]);

      await service.searchTikTokByQueries(['ai influencers'], {
        dateFilter: 'PAST_MONTH',
        limit: 30,
      });

      expect(mockBaseService.runActor).toHaveBeenCalledWith(
        'clockworks/tiktok-scraper',
        {
          resultsPerPage: 30,
          searchQueries: ['ai influencers'],
          searchSection: '',
          videoSearchDateFilter: 'PAST_MONTH',
        },
      );
    });

    it('bills the organization through the hosted runner when a context is given', async () => {
      researchRunner.run.mockResolvedValue([makeTikTokVideo()]);

      await service.searchTikTokByQueries(['ai influencers'], undefined, {
        organizationId: 'org-1',
        origin: 'social-source',
      });

      expect(researchRunner.run).toHaveBeenCalledWith(
        'org-1',
        'clockworks/tiktok-scraper',
        expect.objectContaining({ searchQueries: ['ai influencers'] }),
        { requestScope: 'social-source-hosted', tokenMode: 'hosted-only' },
      );
      expect(mockBaseService.runActor).not.toHaveBeenCalled();
    });

    it('skips the actor run when there is no query', async () => {
      expect(await service.searchTikTokByQueries(['  '])).toEqual([]);
      expect(mockBaseService.runActor).not.toHaveBeenCalled();
    });
  });

  describe('searchTikTokByHashtag()', () => {
    it('should search by hashtag stripping the # prefix', async () => {
      mockBaseService.runActor.mockResolvedValue([]);

      await service.searchTikTokByHashtag('#cooking');

      expect(mockBaseService.runActor).toHaveBeenCalledWith(
        'clockworks/tiktok-scraper',
        expect.objectContaining({ hashtags: ['cooking'] }),
      );
    });

    it('should handle hashtag without # prefix', async () => {
      mockBaseService.runActor.mockResolvedValue([]);

      await service.searchTikTokByHashtag('cooking');

      expect(mockBaseService.runActor).toHaveBeenCalledWith(
        'clockworks/tiktok-scraper',
        expect.objectContaining({ hashtags: ['cooking'] }),
      );
    });

    it('should default to limit 50', async () => {
      mockBaseService.runActor.mockResolvedValue([]);

      await service.searchTikTokByHashtag('viral');

      expect(mockBaseService.runActor).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ resultsPerPage: 50 }),
      );
    });

    it('should respect custom limit', async () => {
      mockBaseService.runActor.mockResolvedValue([]);

      await service.searchTikTokByHashtag('viral', { limit: 25 });

      expect(mockBaseService.runActor).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ resultsPerPage: 25 }),
      );
    });

    it('should return raw videos', async () => {
      const videos = [makeTikTokVideo()];
      mockBaseService.runActor.mockResolvedValue(videos);

      const result = await service.searchTikTokByHashtag('viral');

      expect(result).toEqual(videos);
    });

    it('should return empty array on error', async () => {
      mockBaseService.runActor.mockRejectedValue(new Error('timeout'));

      const result = await service.searchTikTokByHashtag('viral');

      expect(result).toEqual([]);
      expect(mockBaseService.logFailure).toHaveBeenCalled();
    });
  });
  it('governs hosted timelines before legacy token admission with unchanged input', async () => {
    mockBaseService.getApiToken.mockReturnValue(null);
    researchRunner.run.mockResolvedValue([]);
    await expect(
      service.getTikTokUserVideos(
        'creator',
        { limit: 7 },
        { organizationId: 'org-1', origin: 'social-source' },
      ),
    ).resolves.toEqual([]);
    expect(researchRunner.run).toHaveBeenCalledWith(
      'org-1',
      mockBaseService.ACTORS.TIKTOK_SCRAPER,
      { profiles: ['creator'], resultsPerPage: 7 },
      { tokenMode: 'hosted-only', requestScope: 'social-source-hosted' },
    );
    expect(mockBaseService.runActor).not.toHaveBeenCalled();
    expect(mockBaseService.getApiToken).not.toHaveBeenCalled();
  });
  it('governs single posts with the existing actor input', async () => {
    researchRunner.run.mockResolvedValue([{ id: '123' }]);
    mockBaseService.getApiToken.mockReturnValue(null);
    await expect(
      service.getTikTokVideoByUrl('https://tiktok.com/@creator/video/123', {
        organizationId: 'org-1',
        origin: 'social-source',
      }),
    ).resolves.toMatchObject({ id: '123' });
    expect(researchRunner.run).toHaveBeenCalledWith(
      'org-1',
      mockBaseService.ACTORS.TIKTOK_SCRAPER,
      expect.any(Object),
      { tokenMode: 'hosted-only', requestScope: 'social-source-hosted' },
    );
    expect(mockBaseService.runActor).not.toHaveBeenCalled();
  });
});
