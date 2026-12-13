import { TrendThumbnailService } from '@api/collections/trends/services/modules/trend-thumbnail.service';
import { TrendVideoService } from '@api/collections/trends/services/modules/trend-video.service';
import { Timeframe } from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('TrendVideoService', () => {
  const mockLoggerService = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  const mockCacheService = {
    get: vi.fn(),
    set: vi.fn(),
  };

  const mockPlaybackService = {
    removeExpiredCopies: vi.fn(),
  };

  const mockFilesClient = {
    uploadToS3: vi.fn(),
  };

  const mockApifyService = {
    getTikTokSounds: vi.fn(),
    getTikTokVideos: vi.fn(),
    getTrendingHashtags: vi.fn(),
  };

  const mockYoutubeService = {
    getTrends: vi.fn(),
  };

  type MockTrendDelegate = {
    create: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };

  let mockPrisma: {
    $executeRaw: ReturnType<typeof vi.fn>;
    trend: { findMany: ReturnType<typeof vi.fn> };
    trendingHashtag: MockTrendDelegate;
    trendingSound: MockTrendDelegate;
    trendingVideo: MockTrendDelegate;
  };
  let service: TrendVideoService;

  // Helper to build a Prisma-style trending doc with data blob
  const makeVideoDoc = (overrides: Record<string, unknown> = {}) => ({
    createdAt: new Date(),
    data: {
      expiresAt: new Date(Date.now() + 4 * 24 * 60 * 60 * 1000).toISOString(),
      isCurrent: true,
      isDeleted: false,
      ...overrides,
    },
    id: 'video-1',
    isDeleted: false,
    updatedAt: new Date(),
  });

  const makeHashtagDoc = (overrides: Record<string, unknown> = {}) => ({
    createdAt: new Date(),
    data: {
      expiresAt: new Date(Date.now() + 4 * 24 * 60 * 60 * 1000).toISOString(),
      isCurrent: true,
      isDeleted: false,
      ...overrides,
    },
    id: 'hashtag-1',
    isDeleted: false,
    updatedAt: new Date(),
  });

  const makeSoundDoc = (overrides: Record<string, unknown> = {}) => ({
    createdAt: new Date(),
    data: {
      expiresAt: new Date(Date.now() + 4 * 24 * 60 * 60 * 1000).toISOString(),
      isCurrent: true,
      isDeleted: false,
      ...overrides,
    },
    id: 'sound-1',
    isDeleted: false,
    updatedAt: new Date(),
  });

  const refreshHealth = {
    isScrapePaused: vi.fn().mockResolvedValue(false),
    record: vi.fn().mockResolvedValue(undefined),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    refreshHealth.isScrapePaused.mockResolvedValue(false);

    mockPrisma = {
      $executeRaw: vi.fn(),
      trend: { findMany: vi.fn().mockResolvedValue([]) },
      trendingHashtag: {
        create: vi.fn().mockResolvedValue({ id: 'created-hashtag' }),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn().mockResolvedValue({}),
      },
      trendingSound: {
        create: vi.fn().mockResolvedValue({ id: 'created-sound' }),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn().mockResolvedValue({}),
      },
      trendingVideo: {
        create: vi.fn().mockResolvedValue({ id: 'created-video' }),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn().mockResolvedValue({}),
      },
    };

    mockPlaybackService.removeExpiredCopies.mockResolvedValue(0);
    mockFilesClient.uploadToS3.mockResolvedValue({});
    mockCacheService.get.mockResolvedValue(null);
    mockCacheService.set.mockResolvedValue(undefined);
    mockYoutubeService.getTrends.mockResolvedValue([]);

    service = new TrendVideoService(
      mockPrisma as never,
      mockLoggerService as never,
      mockCacheService as never,
      mockApifyService as never,
      mockYoutubeService as never,
      refreshHealth as never,
      mockPlaybackService as never,
      new TrendThumbnailService(
        mockFilesClient as never,
        mockLoggerService as never,
      ),
    );
  });

  it('returns empty viral videos when the database is empty without triggering Apify', async () => {
    mockPrisma.trendingVideo.findMany.mockResolvedValue([]);

    const result = await service.getViralVideos({
      limit: 10,
      timeframe: Timeframe.H24,
    });

    expect(result).toEqual([]);
    expect(mockApifyService.getTikTokVideos).not.toHaveBeenCalled();
    expect(mockPrisma.trendingVideo.findMany).toHaveBeenCalled();
  });

  it('does not fetch viral videos on demand when the database already has data', async () => {
    mockPrisma.trendingVideo.findMany.mockResolvedValue([
      makeVideoDoc({
        externalId: 'video-1',
        platform: 'tiktok',
        title: 'Trend video',
        viralScore: 88,
      }),
    ]);

    const result = await service.getViralVideos({ limit: 10 });

    expect(result).toHaveLength(1);
    expect(mockApifyService.getTikTokVideos).not.toHaveBeenCalled();
    expect(mockPrisma.trendingVideo.findMany).toHaveBeenCalled();
  });

  it('hydrates database IDs even when the JSON payload has no identity', async () => {
    mockPrisma.trendingVideo.findMany.mockResolvedValue([
      {
        ...makeVideoDoc({ externalId: 'youtube-a', platform: 'youtube' }),
        id: 'db-a',
      },
      {
        ...makeVideoDoc({ externalId: 'youtube-b', platform: 'youtube' }),
        id: 'db-b',
      },
    ]);
    const videos = await service.getViralVideos({ limit: 12 });
    expect(videos.map((video) => video.id)).toEqual(['db-a', 'db-b']);
  });

  it('heals escaped emoji stored before provider text was normalized', async () => {
    mockPrisma.trendingVideo.findMany.mockResolvedValue([
      makeVideoDoc({
        description: 'Morning routine \\ud83d\\udd25 #fyp',
        externalId: 'tiktok-escaped',
        hook: 'Morning routine \\ud83d\\udd25',
        platform: 'tiktok',
        title: 'Morning routine \\ud83d\\udd25 #fyp',
      }),
    ]);

    const [viral] = await service.getViralVideos({ limit: 10 });
    const [leader] = await service.getViralLeaderboard({ limit: 10 });

    for (const video of [viral, leader]) {
      expect(video).toMatchObject({
        description: 'Morning routine 🔥 #fyp',
        hook: 'Morning routine 🔥',
        id: 'video-1',
        title: 'Morning routine 🔥 #fyp',
      });
    }
  });

  it('uses actual publication time and independent cache keys for each window', async () => {
    mockPrisma.trendingVideo.findMany.mockResolvedValue([
      makeVideoDoc({
        externalId: 'recent',
        publishedAt: new Date(Date.now() - 3600000).toISOString(),
      }),
      makeVideoDoc({
        externalId: 'two-days',
        publishedAt: new Date(Date.now() - 48 * 3600000).toISOString(),
      }),
      makeVideoDoc({ externalId: 'unknown' }),
      makeVideoDoc({ externalId: 'invalid', publishedAt: 'not-a-date' }),
    ]);
    expect(
      (await service.getViralVideos({ timeframe: Timeframe.H24 })).map(
        (video) => video.externalId,
      ),
    ).toEqual(['recent']);
    expect(
      (await service.getViralVideos({ timeframe: Timeframe.H72 })).map(
        (video) => video.externalId,
      ),
    ).toEqual(['recent', 'two-days']);
    expect(mockCacheService.get).toHaveBeenCalledWith(
      expect.stringContaining(`:time${Timeframe.H24}`),
    );
    expect(mockCacheService.get).toHaveBeenCalledWith(
      expect.stringContaining(`:time${Timeframe.H72}`),
    );
  });

  it('rechecks cached video freshness and publication windows without collection', async () => {
    const recent = new Date().toISOString();
    mockCacheService.get.mockResolvedValue([
      { externalId: 'fresh', isCurrent: true, publishedAt: recent },
      {
        externalId: 'expired',
        isCurrent: true,
        publishedAt: recent,
        expiresAt: '2020-01-01',
      },
      { externalId: 'old', isCurrent: true, publishedAt: '2020-01-01' },
      { externalId: 'retired', isCurrent: false, publishedAt: recent },
    ]);
    expect(
      (await service.getViralVideos({ timeframe: Timeframe.H24 })).map(
        (video) => video.externalId,
      ),
    ).toEqual(['fresh']);
    expect(mockPrisma.trendingVideo.findMany).not.toHaveBeenCalled();
    expect(mockApifyService.getTikTokVideos).not.toHaveBeenCalled();
  });

  it('hydrates hashtag and sound IDs while labeling sample-derived metrics', async () => {
    mockPrisma.trendingHashtag.findMany.mockResolvedValue([
      makeHashtagDoc({ platform: 'instagram', hashtag: 'example' }),
    ]);
    mockPrisma.trendingSound.findMany.mockResolvedValue([
      makeSoundDoc({ platform: 'tiktok', soundId: 'sample' }),
    ]);
    expect((await service.getTrendingHashtags())[0]).toMatchObject({
      id: 'hashtag-1',
      postCountScope: 'observed',
      growthMeasured: false,
    });
    expect((await service.getTrendingSounds())[0]).toMatchObject({
      id: 'sound-1',
      usageCountScope: 'observed',
    });
  });

  it('returns empty hashtags when the database is empty without triggering Apify', async () => {
    mockPrisma.trendingHashtag.findMany.mockResolvedValue([]);

    const result = await service.getTrendingHashtags({ limit: 10 });

    expect(result).toEqual([]);
    expect(mockApifyService.getTrendingHashtags).not.toHaveBeenCalled();
    expect(mockPrisma.trendingHashtag.findMany).toHaveBeenCalled();
  });

  it('returns empty sounds when the database is empty without triggering Apify', async () => {
    mockPrisma.trendingSound.findMany.mockResolvedValue([]);

    const result = await service.getTrendingSounds({ limit: 10 });

    expect(result).toEqual([]);
    expect(mockApifyService.getTikTokSounds).not.toHaveBeenCalled();
    expect(mockPrisma.trendingSound.findMany).toHaveBeenCalled();
  });

  it('filters videos by platform in-memory', async () => {
    mockPrisma.trendingVideo.findMany.mockResolvedValue([
      makeVideoDoc({ platform: 'tiktok', viralScore: 90 }),
      makeVideoDoc({ platform: 'instagram', viralScore: 80 }),
    ]);

    const result = await service.getViralVideos({
      limit: 10,
      platform: 'tiktok',
    });

    expect(result).toHaveLength(1);
    expect((result[0] as Record<string, unknown>).platform).toBe('tiktok');
  });

  it('filters videos by minViralScore in-memory', async () => {
    mockPrisma.trendingVideo.findMany.mockResolvedValue([
      makeVideoDoc({ platform: 'tiktok', viralScore: 90 }),
      makeVideoDoc({ platform: 'tiktok', viralScore: 30 }),
    ]);

    const result = await service.getViralVideos({
      limit: 10,
      minViralScore: 50,
    });

    expect(result).toHaveLength(1);
    expect((result[0] as Record<string, unknown>).viralScore).toBe(90);
  });

  it('returns empty for hashtags filtered by platform', async () => {
    mockPrisma.trendingHashtag.findMany.mockResolvedValue([
      makeHashtagDoc({
        hashtag: '#test',
        platform: 'instagram',
        postCount: 100,
      }),
    ]);

    const result = await service.getTrendingHashtags({
      limit: 10,
      platform: 'tiktok',
    });

    expect(result).toHaveLength(0);
  });

  describe('fetchAndCacheViralVideos', () => {
    it('uses native YouTube discovery before the governed Apify fallback', async () => {
      mockYoutubeService.getTrends.mockResolvedValue([
        {
          channelTitle: 'Native channel',
          commentCount: 4,
          id: 'native-video',
          likeCount: 25,
          publishedAt: '2026-08-31T08:00:00.000Z',
          tags: [],
          title: 'Native trend',
          url: 'https://youtube.test/watch?v=native-video',
          viewCount: 1000,
        },
      ]);

      await expect(
        service.fetchAndCacheViralVideos('youtube', 12),
      ).resolves.toBe(1);

      expect(mockYoutubeService.getTrends).toHaveBeenCalledWith('US', 12);
      expect(mockPrisma.trendingVideo.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          data: expect.objectContaining({
            externalId: 'native-video',
            provider: 'youtube-data-api-v3',
          }),
        }),
      });
    });

    it('scores native YouTube velocity from the publication age', async () => {
      mockYoutubeService.getTrends.mockResolvedValue([
        {
          channelTitle: 'Older native channel',
          commentCount: 4,
          id: 'older-native-video',
          likeCount: 25,
          publishedAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
          tags: [],
          title: 'Older native trend',
          url: 'https://youtube.test/watch?v=older-native-video',
          viewCount: 1008,
        },
      ]);

      await service.fetchAndCacheViralVideos('youtube', 12);

      expect(mockPrisma.trendingVideo.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          data: expect.objectContaining({ velocity: 21 }),
        }),
      });
    });

    it('reads existing videos once for the whole batch and updates the match', async () => {
      mockApifyService.getTikTokVideos.mockResolvedValue([
        { externalId: 'a', title: 'A' },
        { externalId: 'b', title: 'B' },
        { externalId: 'c', title: 'C' },
      ]);
      mockPrisma.trendingVideo.findMany.mockResolvedValue([
        {
          ...makeVideoDoc({ externalId: 'b', platform: 'tiktok' }),
          id: 'video-b',
        },
      ]);

      await service.fetchAndCacheViralVideos('tiktok', 3);

      expect(mockPrisma.trendingVideo.findMany).toHaveBeenCalledTimes(1);
      expect(mockPrisma.trendingVideo.update).toHaveBeenCalledTimes(1);
      expect(mockPrisma.trendingVideo.update).toHaveBeenCalledWith({
        data: { data: expect.objectContaining({ externalId: 'b' }) },
        where: { id: 'video-b' },
      });
      expect(mockPrisma.trendingVideo.create).toHaveBeenCalledTimes(2);
      expect(mockLoggerService.error).not.toHaveBeenCalled();
    });

    it('keeps a saved playback copy through a re-scrape and restarts its seven days', async () => {
      const staleExpiry = Date.now() + 60_000;
      mockApifyService.getTikTokVideos.mockResolvedValue([
        { externalId: 'b', title: 'B again' },
      ]);
      mockPrisma.trendingVideo.findMany.mockResolvedValue([
        {
          ...makeVideoDoc({
            externalId: 'b',
            platform: 'tiktok',
            playbackExpiresAtMs: staleExpiry,
            playbackKey: 'assets/trend-playback/b.mp4',
            playbackUrl: 'https://cdn.test/assets/trend-playback/b.mp4',
          }),
          id: 'video-b',
        },
      ]);

      await service.fetchAndCacheViralVideos('tiktok', 1);

      const written = mockPrisma.trendingVideo.update.mock.calls[0]?.[0].data
        .data as Record<string, unknown>;
      expect(written.title).toBe('B again');
      expect(written.playbackKey).toBe('assets/trend-playback/b.mp4');
      expect(written.playbackUrl).toBe(
        'https://cdn.test/assets/trend-playback/b.mp4',
      );
      expect(written.playbackExpiresAtMs as number).toBeGreaterThan(
        Date.now() + 6.9 * 24 * 60 * 60 * 1000,
      );
    });

    it('stores a scraped TikTok cover on the CDN so it outlives the signed link', async () => {
      mockApifyService.getTikTokVideos.mockResolvedValue([
        {
          externalId: '7351',
          thumbnailUrl: 'https://p16-sign.tiktokcdn.com/cover.jpeg?x-expires=1',
          title: 'Dance',
        },
      ]);
      mockFilesClient.uploadToS3.mockResolvedValue({
        publicUrl: 'https://cdn.test/ingredients/trend-thumbnails/tiktok/7351',
        s3Key: 'ingredients/trend-thumbnails/tiktok/7351',
      });

      await service.fetchAndCacheViralVideos('tiktok', 1);

      expect(mockFilesClient.uploadToS3).toHaveBeenCalledWith(
        'tiktok/7351',
        'trend-thumbnails',
        {
          type: 'url',
          url: 'https://p16-sign.tiktokcdn.com/cover.jpeg?x-expires=1',
        },
      );
      const written = mockPrisma.trendingVideo.create.mock.calls[0]?.[0].data
        .data as Record<string, unknown>;
      expect(written.thumbnailUrl).toBe(
        'https://cdn.test/ingredients/trend-thumbnails/tiktok/7351',
      );
      expect(written.thumbnailStorageKey).toBe(
        'ingredients/trend-thumbnails/tiktok/7351',
      );
    });

    it('reuses the stored cover on a re-scrape instead of copying it again', async () => {
      mockApifyService.getTikTokVideos.mockResolvedValue([
        {
          externalId: 'b',
          thumbnailUrl: 'https://p16-sign.tiktokcdn.com/new.jpeg',
          title: 'B again',
        },
      ]);
      mockPrisma.trendingVideo.findMany.mockResolvedValue([
        {
          ...makeVideoDoc({
            externalId: 'b',
            platform: 'tiktok',
            thumbnailStorageKey: 'ingredients/trend-thumbnails/tiktok/b',
            thumbnailUrl:
              'https://cdn.test/ingredients/trend-thumbnails/tiktok/b',
          }),
          id: 'video-b',
        },
      ]);

      await service.fetchAndCacheViralVideos('tiktok', 1);

      expect(mockFilesClient.uploadToS3).not.toHaveBeenCalled();
      const written = mockPrisma.trendingVideo.update.mock.calls[0]?.[0].data
        .data as Record<string, unknown>;
      expect(written.thumbnailUrl).toBe(
        'https://cdn.test/ingredients/trend-thumbnails/tiktok/b',
      );
    });

    it('keeps the scraped cover and the video when the copy fails', async () => {
      mockApifyService.getTikTokVideos.mockResolvedValue([
        {
          externalId: 'c',
          thumbnailUrl: 'https://p16-sign.tiktokcdn.com/c.jpeg',
          title: 'C',
        },
      ]);
      mockFilesClient.uploadToS3.mockRejectedValue(new Error('files down'));

      await expect(service.fetchAndCacheViralVideos('tiktok', 1)).resolves.toBe(
        1,
      );

      const written = mockPrisma.trendingVideo.create.mock.calls[0]?.[0].data
        .data as Record<string, unknown>;
      expect(written.thumbnailUrl).toBe(
        'https://p16-sign.tiktokcdn.com/c.jpeg',
      );
      expect(written).not.toHaveProperty('thumbnailStorageKey');
    });

    it('does not invent playback fields for a video that has no saved copy', async () => {
      mockApifyService.getTikTokVideos.mockResolvedValue([
        { externalId: 'b', title: 'B' },
      ]);
      mockPrisma.trendingVideo.findMany.mockResolvedValue([
        {
          ...makeVideoDoc({ externalId: 'b', platform: 'tiktok' }),
          id: 'video-b',
        },
      ]);

      await service.fetchAndCacheViralVideos('tiktok', 1);

      const written = mockPrisma.trendingVideo.update.mock.calls[0]?.[0].data
        .data as Record<string, unknown>;
      expect(written).not.toHaveProperty('playbackUrl');
    });

    it('looks up only the fetched ids on the refreshed platform', async () => {
      mockApifyService.getTikTokVideos.mockResolvedValue([
        { externalId: 'a', title: 'A' },
        { title: 'no id' },
        { externalId: 'b', title: 'B' },
      ]);
      mockPrisma.trendingVideo.findMany.mockResolvedValue([]);

      await service.fetchAndCacheViralVideos('tiktok', 3);

      expect(mockPrisma.trendingVideo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            isDeleted: false,
            lookupKey: { in: ['a', 'b'] },
            platform: 'tiktok',
          },
        }),
      );
    });

    it('creates a new video when no existing record matches', async () => {
      mockApifyService.getTikTokVideos.mockResolvedValue([
        { externalId: 'a', title: 'A' },
      ]);
      mockPrisma.trendingVideo.findMany.mockResolvedValue([]);

      await service.fetchAndCacheViralVideos('tiktok', 1);

      expect(mockPrisma.trendingVideo.update).not.toHaveBeenCalled();
      expect(mockPrisma.trendingVideo.create).toHaveBeenCalledTimes(1);
    });

    it('does not match the same externalId on another platform', async () => {
      mockApifyService.getTikTokVideos.mockResolvedValue([
        { externalId: 'a', title: 'A' },
      ]);
      mockPrisma.trendingVideo.findMany.mockResolvedValue([
        {
          ...makeVideoDoc({ externalId: 'a', platform: 'instagram' }),
          id: 'video-instagram',
        },
      ]);

      await service.fetchAndCacheViralVideos('tiktok', 1);

      expect(mockPrisma.trendingVideo.update).not.toHaveBeenCalled();
      expect(mockPrisma.trendingVideo.create).toHaveBeenCalledTimes(1);
    });

    it('keeps the newest row per key when duplicates exist', async () => {
      mockApifyService.getTikTokVideos.mockResolvedValue([
        { externalId: 'a', title: 'A' },
      ]);
      // Rows arrive `createdAt desc`, so the first duplicate is the newest.
      mockPrisma.trendingVideo.findMany.mockResolvedValue([
        {
          ...makeVideoDoc({ externalId: 'a', platform: 'tiktok' }),
          id: 'video-newest',
        },
        {
          ...makeVideoDoc({ externalId: 'a', platform: 'tiktok' }),
          id: 'video-oldest',
        },
      ]);

      await service.fetchAndCacheViralVideos('tiktok', 1);

      expect(mockPrisma.trendingVideo.update).toHaveBeenCalledWith({
        data: { data: expect.objectContaining({ externalId: 'a' }) },
        where: { id: 'video-newest' },
      });
    });

    it('updates the row it just created when a key repeats inside one batch', async () => {
      mockApifyService.getTikTokVideos.mockResolvedValue([
        { externalId: 'a', title: 'first' },
        { externalId: 'a', title: 'second' },
      ]);
      mockPrisma.trendingVideo.findMany.mockResolvedValue([]);

      await service.fetchAndCacheViralVideos('tiktok', 2);

      expect(mockPrisma.trendingVideo.create).toHaveBeenCalledTimes(1);
      expect(mockPrisma.trendingVideo.update).toHaveBeenCalledWith({
        data: { data: expect.objectContaining({ title: 'second' }) },
        where: { id: 'created-video' },
      });
    });

    it('skips the read entirely when the provider returns nothing', async () => {
      mockApifyService.getTikTokVideos.mockResolvedValue([]);

      await service.fetchAndCacheViralVideos('tiktok', 5);

      expect(mockPrisma.trendingVideo.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.trendingVideo.create).not.toHaveBeenCalled();
    });

    it('sanitizes NUL bytes and unpaired surrogates for videos with and without externalId', async () => {
      const loneHigh = String.fromCharCode(0xd83d);
      mockApifyService.getTikTokVideos.mockResolvedValue([
        {
          description: `clip\u0000desc ${loneHigh}🔥`,
          externalId: 'vid-dirty',
          title: `title\u0000${loneHigh}`,
        },
        {
          description: `no-id\u0000desc ${loneHigh}`,
          title: `no-id\u0000title`,
        },
      ]);
      mockPrisma.trendingVideo.findMany.mockResolvedValue([]);

      await expect(service.fetchAndCacheViralVideos('tiktok', 2)).resolves.toBe(
        2,
      );

      const firstPayload = mockPrisma.trendingVideo.create.mock.calls[0]?.[0]
        .data.data as Record<string, unknown>;
      const secondPayload = mockPrisma.trendingVideo.create.mock.calls[1]?.[0]
        .data.data as Record<string, unknown>;

      expect(firstPayload).toMatchObject({
        description: 'clipdesc 🔥',
        externalId: 'vid-dirty',
        title: 'title',
      });
      expect(secondPayload).toMatchObject({
        description: 'no-iddesc ',
        title: 'no-idtitle',
      });
      expect(typeof secondPayload.expiresAt).toBe('string');
    });

    it('continues caching remaining videos when a single video write fails', async () => {
      mockApifyService.getTikTokVideos.mockResolvedValue([
        { externalId: 'bad-video', title: 'Bad' },
        { externalId: 'good-video', title: 'Good' },
      ]);
      mockPrisma.trendingVideo.findMany.mockResolvedValue([]);
      mockPrisma.trendingVideo.create
        .mockRejectedValueOnce(new Error('P2007: invalid input syntax'))
        .mockResolvedValueOnce({ id: 'created-good' });

      await expect(service.fetchAndCacheViralVideos('tiktok', 2)).resolves.toBe(
        1,
      );

      const secondPayload = mockPrisma.trendingVideo.create.mock.calls[1]?.[0]
        .data.data as Record<string, unknown>;
      expect(secondPayload).toMatchObject({
        externalId: 'good-video',
        title: 'Good',
      });
      expect(mockLoggerService.warn).toHaveBeenCalled();
    });

    it('fails the batch when every video write fails', async () => {
      mockApifyService.getTikTokVideos.mockResolvedValue([
        { externalId: 'bad-video', title: 'Bad' },
      ]);
      mockPrisma.trendingVideo.findMany.mockResolvedValue([]);
      mockPrisma.trendingVideo.create.mockRejectedValueOnce(
        new Error('database unavailable'),
      );

      await expect(service.fetchAndCacheViralVideos('tiktok', 1)).resolves.toBe(
        0,
      );
      expect(mockLoggerService.error).toHaveBeenCalled();
    });
  });

  describe('fetchAndCacheHashtags', () => {
    it('reads existing hashtags once for the whole batch and updates the match', async () => {
      mockApifyService.getTrendingHashtags.mockResolvedValue([
        { hashtag: '#one' },
        { hashtag: '#two' },
        { hashtag: '#three' },
      ]);
      mockPrisma.trendingHashtag.findMany.mockResolvedValue([
        {
          ...makeHashtagDoc({ hashtag: '#two', platform: 'tiktok' }),
          id: 'hashtag-two',
        },
      ]);

      await service.fetchAndCacheHashtags('tiktok', 3);

      expect(mockPrisma.trendingHashtag.findMany).toHaveBeenCalledTimes(1);
      expect(mockPrisma.trendingHashtag.update).toHaveBeenCalledTimes(1);
      expect(mockPrisma.trendingHashtag.update).toHaveBeenCalledWith({
        data: { data: expect.objectContaining({ hashtag: '#two' }) },
        where: { id: 'hashtag-two' },
      });
      expect(mockPrisma.trendingHashtag.create).toHaveBeenCalledTimes(2);
      expect(mockLoggerService.error).not.toHaveBeenCalled();
    });

    it('creates a new hashtag when no existing record matches', async () => {
      mockApifyService.getTrendingHashtags.mockResolvedValue([
        { hashtag: '#one' },
      ]);
      mockPrisma.trendingHashtag.findMany.mockResolvedValue([
        {
          ...makeHashtagDoc({ hashtag: '#one', platform: 'instagram' }),
          id: 'hashtag-instagram',
        },
      ]);

      await service.fetchAndCacheHashtags('tiktok', 1);

      expect(mockPrisma.trendingHashtag.update).not.toHaveBeenCalled();
      expect(mockPrisma.trendingHashtag.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('deriveAndCacheTwitterHashtags', () => {
    it('stores the hashtags among the stored X trends without buying anything', async () => {
      mockPrisma.trend.findMany.mockResolvedValue([
        {
          data: { growthRate: 12, mentions: 5400 },
          topic: '#LaunchDay',
          viralityScore: 90,
        },
        { data: { mentions: 10 }, topic: '#launchday', viralityScore: 40 },
      ]);

      const count = await service.deriveAndCacheTwitterHashtags(12);

      expect(count).toBe(1);
      expect(mockApifyService.getTrendingHashtags).not.toHaveBeenCalled();
      expect(mockPrisma.trendingHashtag.create).toHaveBeenCalledWith({
        data: {
          data: expect.objectContaining({
            growthRate: 12,
            hashtag: 'LaunchDay',
            platform: 'twitter',
            postCount: 5400,
            postCountScope: 'platform',
            viralityScore: 90,
          }),
          isDeleted: false,
        },
      });
    });

    it('records a successful empty refresh when no X trend is a hashtag', async () => {
      mockPrisma.trend.findMany.mockResolvedValue([]);

      await expect(service.deriveAndCacheTwitterHashtags()).resolves.toBe(0);

      expect(refreshHealth.record).toHaveBeenCalledWith(null, [
        expect.objectContaining({
          dataset: 'hashtags',
          outcome: 'native_empty',
          platform: 'twitter',
          reason: 'native_empty',
          lastSuccessfulRefreshAt: expect.any(String),
        }),
      ]);
    });
  });

  describe('fetchAndCacheSounds', () => {
    it('reads existing sounds once for the whole batch and updates the match', async () => {
      mockApifyService.getTikTokSounds.mockResolvedValue([
        { soundId: 's1' },
        { soundId: 's2' },
        { soundId: 's3' },
      ]);
      mockPrisma.trendingSound.findMany.mockResolvedValue([
        { ...makeSoundDoc({ soundId: 's2' }), id: 'sound-two' },
      ]);

      await service.fetchAndCacheSounds(3);

      expect(mockPrisma.trendingSound.findMany).toHaveBeenCalledTimes(1);
      expect(mockPrisma.trendingSound.update).toHaveBeenCalledTimes(1);
      expect(mockPrisma.trendingSound.update).toHaveBeenCalledWith({
        data: { data: expect.objectContaining({ soundId: 's2' }) },
        where: { id: 'sound-two' },
      });
      expect(mockPrisma.trendingSound.create).toHaveBeenCalledTimes(2);
      expect(mockLoggerService.error).not.toHaveBeenCalled();
    });

    it('creates a new sound when no existing record matches', async () => {
      mockApifyService.getTikTokSounds.mockResolvedValue([{ soundId: 's1' }]);
      mockPrisma.trendingSound.findMany.mockResolvedValue([]);

      await service.fetchAndCacheSounds(1);

      expect(mockPrisma.trendingSound.update).not.toHaveBeenCalled();
      expect(mockPrisma.trendingSound.create).toHaveBeenCalledTimes(1);
    });
  });
  it.each([
    { native: 'available', outcome: 'native_available', isSuccess: true },
    { native: 'failed', outcome: 'native_failed', isSuccess: false },
  ] as const)(
    'records completed YouTube video dataset outcome $outcome',
    async ({ native, outcome, isSuccess }) => {
      if (native === 'available')
        mockYoutubeService.getTrends.mockResolvedValue([
          {
            id: 'video-1',
            title: 'News',
            viewCount: 1,
            likeCount: 0,
            commentCount: 0,
          },
        ]);
      else
        mockYoutubeService.getTrends.mockRejectedValue(
          new Error('native secret'),
        );
      await service.fetchAndCacheViralVideos('youtube');
      expect(refreshHealth.record).toHaveBeenCalledWith(null, [
        expect.objectContaining({
          dataset: 'videos',
          platform: 'youtube',
          outcome,
          lastAttemptAt: expect.any(String),
        }),
      ]);
      const receipt = refreshHealth.record.mock.calls.at(-1)?.[1][0];
      expect(receipt.lastSuccessfulRefreshAt !== null).toBe(isSuccess);
    },
  );

  it('records empty hashtag and sound refreshes instead of losing zero-count attempts', async () => {
    mockApifyService.getTrendingHashtags.mockResolvedValue([]);
    mockApifyService.getTikTokSounds.mockResolvedValue([]);
    await service.fetchAndCacheHashtags('tiktok');
    await service.fetchAndCacheSounds();
    expect(refreshHealth.record).toHaveBeenCalledWith(null, [
      expect.objectContaining({
        dataset: 'hashtags',
        outcome: 'fallback_empty',
        lastSuccessfulRefreshAt: expect.any(String),
      }),
    ]);
    expect(refreshHealth.record).toHaveBeenCalledWith(null, [
      expect.objectContaining({
        dataset: 'sounds',
        outcome: 'fallback_empty',
        lastSuccessfulRefreshAt: expect.any(String),
      }),
    ]);
  });

  it('records fallback_failed without a successful refresh when Apify throws for sounds, hashtags and TikTok videos', async () => {
    mockApifyService.getTikTokSounds.mockRejectedValue(new Error('blocked'));
    mockApifyService.getTrendingHashtags.mockRejectedValue(
      new Error('blocked'),
    );
    mockApifyService.getTikTokVideos.mockRejectedValue(new Error('blocked'));

    await service.fetchAndCacheSounds();
    await service.fetchAndCacheHashtags('tiktok');
    await service.fetchAndCacheViralVideos('tiktok');

    for (const dataset of ['sounds', 'hashtags', 'videos']) {
      expect(refreshHealth.record).toHaveBeenCalledWith(null, [
        expect.objectContaining({
          dataset,
          lastSuccessfulRefreshAt: null,
          outcome: 'fallback_failed',
          reason: 'provider_failed',
        }),
      ]);
    }
  });

  describe('a paused paid scrape', () => {
    beforeEach(() => {
      refreshHealth.isScrapePaused.mockResolvedValue(true);
    });

    it('is not bought and leaves no receipt for TikTok videos, Instagram hashtags and sounds', async () => {
      await expect(service.fetchAndCacheViralVideos('tiktok')).resolves.toBe(0);
      await expect(service.fetchAndCacheHashtags('instagram')).resolves.toBe(0);
      await expect(service.fetchAndCacheSounds()).resolves.toBe(0);

      expect(mockApifyService.getTikTokVideos).not.toHaveBeenCalled();
      expect(mockApifyService.getTrendingHashtags).not.toHaveBeenCalled();
      expect(mockApifyService.getTikTokSounds).not.toHaveBeenCalled();
      expect(refreshHealth.isScrapePaused).toHaveBeenCalledWith({
        dataset: 'videos',
        platform: 'tiktok',
      });
      expect(refreshHealth.isScrapePaused).toHaveBeenCalledWith({
        dataset: 'hashtags',
        platform: 'instagram',
      });
      expect(refreshHealth.isScrapePaused).toHaveBeenCalledWith({
        dataset: 'sounds',
        platform: 'tiktok',
      });
      for (const [, evidence] of refreshHealth.record.mock.calls)
        expect(evidence).toEqual([]);
    });

    it('still derives X hashtags, which cost nothing', async () => {
      await service.deriveAndCacheTwitterHashtags();

      expect(refreshHealth.isScrapePaused).not.toHaveBeenCalled();
      expect(refreshHealth.record).toHaveBeenCalledWith(null, [
        expect.objectContaining({ dataset: 'hashtags', platform: 'twitter' }),
      ]);
    });
  });

  describe('markExpiredVideosAsHistorical', () => {
    it('returns the expired count after deleting the lapsed playback copies', async () => {
      mockPrisma.$executeRaw.mockResolvedValue(4);

      await expect(service.markExpiredVideosAsHistorical()).resolves.toBe(4);
      expect(mockPlaybackService.removeExpiredCopies).toHaveBeenCalledTimes(1);
    });

    it('still returns the expired count when the copy sweep fails', async () => {
      mockPrisma.$executeRaw.mockResolvedValue(4);
      mockPlaybackService.removeExpiredCopies.mockRejectedValue(
        new Error('files service down'),
      );

      await expect(service.markExpiredVideosAsHistorical()).resolves.toBe(4);
      expect(mockLoggerService.warn).toHaveBeenCalledWith(
        'Expired trend playback sweep failed',
        { error: 'files service down' },
      );
    });
  });
});
