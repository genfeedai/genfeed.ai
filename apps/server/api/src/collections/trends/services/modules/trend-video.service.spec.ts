import { createTrendVideoWorld } from '@api/collections/trends/services/modules/trend-video.world.testing';
import { Timeframe } from '@genfeedai/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2026-10-15T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const inDays = (days: number) =>
  new Date(Date.now() + days * DAY_MS).toISOString();

const youtubeVideo = (overrides: Record<string, unknown> = {}) => ({
  channelTitle: 'Native channel',
  commentCount: 4,
  id: 'native-video',
  likeCount: 25,
  publishedAt: ago(4 * HOUR_MS),
  tags: [],
  title: 'Native trend',
  url: 'https://youtube.test/watch?v=native-video',
  viewCount: 1000,
  ...overrides,
});

describe('TrendVideoService', () => {
  let world: ReturnType<typeof createTrendVideoWorld>;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    world = createTrendVideoWorld();
  });

  afterEach(() => vi.useRealTimers());

  const externalIds = (videos: Array<{ externalId?: string }>) =>
    videos.map((video) => video.externalId);

  describe('reading viral videos', () => {
    it('answers an empty catalogue with nothing and buys nothing', async () => {
      await expect(
        world.service.getViralVideos({ limit: 10 }),
      ).resolves.toEqual([]);
      expect(world.bought).toEqual([]);
      expect(world.youtubeRequests).toEqual([]);
      expect(world.cached.size).toBe(0);
    });

    it('returns stored videos by their row id, most viewed first', async () => {
      const quiet = world.addTrend('trendingVideo', {
        externalId: 'quiet',
        platform: 'youtube',
        viewCount: 5,
      });
      const loud = world.addTrend('trendingVideo', {
        externalId: 'loud',
        platform: 'youtube',
        viewCount: 500,
      });

      const videos = await world.service.getViralVideos({ limit: 10 });

      expect(videos.map((video) => video.id)).toEqual([loud.id, quiet.id]);
      expect(world.bought).toEqual([]);
    });

    it('leaves out deleted, historical and expired rows', async () => {
      world.addTrend('trendingVideo', { externalId: 'live' });
      world.addTrend(
        'trendingVideo',
        { externalId: 'deleted' },
        { isDeleted: true },
      );
      world.addTrend('trendingVideo', {
        externalId: 'historical',
        isCurrent: false,
      });
      world.addTrend('trendingVideo', {
        expiresAt: ago(HOUR_MS),
        externalId: 'expired',
      });

      expect(externalIds(await world.service.getViralVideos())).toEqual([
        'live',
      ]);
    });

    it('narrows by platform and by minimum viral score', async () => {
      world.addTrend('trendingVideo', {
        externalId: 'tiktok-strong',
        platform: 'tiktok',
        viralScore: 90,
      });
      world.addTrend('trendingVideo', {
        externalId: 'tiktok-weak',
        platform: 'tiktok',
        viralScore: 30,
      });
      world.addTrend('trendingVideo', {
        externalId: 'instagram-strong',
        platform: 'instagram',
        viralScore: 80,
      });

      expect(
        externalIds(
          await world.service.getViralVideos({
            minViralScore: 50,
            platform: 'tiktok',
          }),
        ),
      ).toEqual(['tiktok-strong']);
    });

    it('lists a stored YouTube video by its views, without its old scores', async () => {
      const scores = { engagementRate: 9, velocity: 400, viralScore: 88 };
      world.addTrend('trendingVideo', {
        ...scores,
        externalId: 'video',
        platform: 'youtube',
        viewCount: 900,
      });
      world.addTrend('trendingVideo', {
        ...scores,
        externalId: 'clip',
        platform: 'tiktok',
        viewCount: 100,
      });

      const [video, clip] = await world.service.getViralVideos();

      expect(video).toMatchObject({ externalId: 'video', viewCount: 900 });
      expect(clip).toMatchObject({ externalId: 'clip', ...scores });
      for (const score of Object.keys(scores))
        expect(video).not.toHaveProperty(score);
    });

    it('windows on the real publication time and caches each window apart', async () => {
      world.addTrend('trendingVideo', {
        externalId: 'recent',
        publishedAt: ago(HOUR_MS),
        viewCount: 2,
      });
      world.addTrend('trendingVideo', {
        externalId: 'two-days',
        publishedAt: ago(48 * HOUR_MS),
        viewCount: 1,
      });
      world.addTrend('trendingVideo', { externalId: 'unknown' });
      world.addTrend('trendingVideo', {
        externalId: 'invalid',
        publishedAt: 'not-a-date',
      });

      const day = await world.service.getViralVideos({
        timeframe: Timeframe.H24,
      });
      const threeDays = await world.service.getViralVideos({
        timeframe: Timeframe.H72,
      });

      expect(externalIds(day)).toEqual(['recent']);
      expect(externalIds(threeDays)).toEqual(['recent', 'two-days']);
      expect(world.cached.size).toBe(2);
    });

    it('rechecks a cached list for freshness without collecting again', async () => {
      world.addTrend('trendingVideo', {
        expiresAt: inDays(1),
        externalId: 'short-lived',
        publishedAt: ago(HOUR_MS),
        viewCount: 2,
      });
      world.addTrend('trendingVideo', {
        externalId: 'ageing',
        publishedAt: ago(23 * HOUR_MS),
        viewCount: 1,
      });
      world.addTrend('trendingVideo', {
        externalId: 'lasting',
        publishedAt: ago(HOUR_MS),
      });
      await world.service.getViralVideos({ timeframe: Timeframe.H72 });
      await world.service.getViralVideos({ timeframe: Timeframe.H24 });
      world.rows('trendingVideo').length = 0;

      vi.setSystemTime(new Date(NOW.getTime() + 2 * HOUR_MS));
      expect(
        externalIds(
          await world.service.getViralVideos({ timeframe: Timeframe.H24 }),
        ),
      ).toEqual(['short-lived', 'lasting']);
      vi.setSystemTime(new Date(NOW.getTime() + 2 * DAY_MS));
      expect(
        externalIds(
          await world.service.getViralVideos({ timeframe: Timeframe.H72 }),
        ),
      ).toEqual(['ageing', 'lasting']);
      expect(world.bought).toEqual([]);
    });

    it('heals escaped emoji stored before provider text was normalized', async () => {
      world.addTrend('trendingVideo', {
        description: 'Morning routine \\ud83d\\udd25 #fyp',
        externalId: 'tiktok-escaped',
        hook: 'Morning routine \\ud83d\\udd25',
        platform: 'tiktok',
        title: 'Morning routine \\ud83d\\udd25 #fyp',
      });

      const [viral] = await world.service.getViralVideos();
      const [leader] = await world.service.getViralLeaderboard();

      for (const video of [viral, leader])
        expect(video).toMatchObject({
          description: 'Morning routine 🔥 #fyp',
          hook: 'Morning routine 🔥',
          title: 'Morning routine 🔥 #fyp',
        });
    });
  });

  describe('the viral leaderboard', () => {
    it('ranks the videos stored inside the window by velocity', async () => {
      world.addTrend('trendingVideo', { externalId: 'slow', velocity: 1 });
      world.addTrend('trendingVideo', { externalId: 'fast', velocity: 9 });
      world.addTrend(
        'trendingVideo',
        { externalId: 'last-week', velocity: 99 },
        { createdAt: new Date(NOW.getTime() - 2 * DAY_MS) },
      );

      expect(externalIds(await world.service.getViralLeaderboard())).toEqual([
        'fast',
        'slow',
      ]);
      expect(
        externalIds(
          await world.service.getViralLeaderboard({ timeframe: Timeframe.D7 }),
        ),
      ).toEqual(['last-week', 'fast', 'slow']);
    });
  });

  describe('reading hashtags and sounds', () => {
    it('answers an empty catalogue with nothing and buys nothing', async () => {
      await expect(world.service.getTrendingHashtags()).resolves.toEqual([]);
      await expect(world.service.getTrendingSounds()).resolves.toEqual([]);
      expect(world.bought).toEqual([]);
    });

    it('returns row ids and labels counts taken from a sample', async () => {
      const instagram = world.addTrend('trendingHashtag', {
        hashtag: 'example',
        platform: 'instagram',
        postCount: 2,
      });
      const tiktok = world.addTrend('trendingHashtag', {
        hashtag: 'other',
        platform: 'tiktok',
        postCount: 1,
      });
      const sound = world.addTrend('trendingSound', { soundId: 'sample' });

      await expect(world.service.getTrendingHashtags()).resolves.toMatchObject([
        {
          growthMeasured: false,
          id: instagram.id,
          postCountScope: 'observed',
        },
        { id: tiktok.id, postCountScope: 'platform' },
      ]);
      await expect(world.service.getTrendingSounds()).resolves.toMatchObject([
        { id: sound.id, usageCountScope: 'observed' },
      ]);
    });

    it('returns only the hashtags of the platform asked for', async () => {
      world.addTrend('trendingHashtag', {
        hashtag: 'insta',
        platform: 'instagram',
      });

      await expect(
        world.service.getTrendingHashtags({ platform: 'tiktok' }),
      ).resolves.toEqual([]);
    });
  });

  describe('collecting videos', () => {
    it('stores what YouTube itself reports, without a paid fallback', async () => {
      world.answers.youtube = [youtubeVideo()];

      await expect(
        world.service.fetchAndCacheViralVideos('youtube', 12),
      ).resolves.toBe(1);

      expect(world.youtubeRequests).toEqual([{ limit: 12, region: 'US' }]);
      expect(world.bought).toEqual([]);
      expect(world.stored('trendingVideo')).toMatchObject([
        {
          creatorHandle: 'Native channel',
          externalId: 'native-video',
          platform: 'youtube',
          provider: 'youtube-data-api-v3',
          videoUrl: 'https://youtube.test/watch?v=native-video',
        },
      ]);
    });

    it('stores the counters of a YouTube video and no score', async () => {
      world.answers.youtube = [
        youtubeVideo({ publishedAt: ago(48 * HOUR_MS), viewCount: 1008 }),
      ];

      await world.service.fetchAndCacheViralVideos('youtube');

      const [stored] = world.stored('trendingVideo');
      expect(stored).toMatchObject({ viewCount: 1008 });
      for (const score of ['engagementRate', 'velocity', 'viralScore'])
        expect(stored).not.toHaveProperty(score);
    });

    it.each([
      { native: 'answers', outcome: 'native_available', isSuccess: true },
      { native: 'fails', outcome: 'native_failed', isSuccess: false },
    ])(
      'writes a $outcome receipt when YouTube $native',
      async ({ native, outcome, isSuccess }) => {
        world.answers.youtube =
          native === 'answers' ? [youtubeVideo()] : new Error('native secret');

        await world.service.fetchAndCacheViralVideos('youtube');

        const [receipt] = world.receipts;
        expect(receipt).toMatchObject({
          dataset: 'videos',
          lastAttemptAt: NOW.toISOString(),
          outcome,
          platform: 'youtube',
        });
        expect(receipt.lastSuccessfulRefreshAt).toBe(
          isSuccess ? NOW.toISOString() : null,
        );
        expect(world.bought).toEqual([]);
      },
    );

    it('has no source for any other platform', async () => {
      await expect(
        world.service.fetchAndCacheViralVideos('instagram'),
      ).resolves.toBe(0);
      expect(world.bought).toEqual([]);
      expect(world.receipts).toEqual([]);
    });

    it('updates a video it already holds and adds the others', async () => {
      const known = world.addTrend('trendingVideo', {
        externalId: 'b',
        platform: 'tiktok',
        title: 'Old B',
      });
      world.answers.videos = ['a', 'b', 'c'].map((externalId) => ({
        externalId,
        platform: 'tiktok',
        title: externalId.toUpperCase(),
      }));

      await expect(
        world.service.fetchAndCacheViralVideos('tiktok', 3),
      ).resolves.toBe(3);

      expect(world.bought).toEqual(['tiktok videos 3']);
      expect(world.stored('trendingVideo').map((video) => video.title)).toEqual(
        ['B', 'A', 'C'],
      );
      expect(world.rows('trendingVideo')[0].id).toBe(known.id);
    });

    it('keeps each new video current for four days', async () => {
      world.answers.videos = [{ externalId: 'a', platform: 'tiktok' }];

      await world.service.fetchAndCacheViralVideos('tiktok');

      expect(world.stored('trendingVideo')).toMatchObject([
        { expiresAt: inDays(4), isCurrent: true, isDeleted: false },
      ]);
    });

    it('does not overwrite the same external id on another platform or a deleted row', async () => {
      world.addTrend('trendingVideo', {
        externalId: 'a',
        platform: 'instagram',
        title: 'Instagram A',
      });
      world.addTrend(
        'trendingVideo',
        { externalId: 'a', platform: 'tiktok', title: 'Deleted A' },
        { isDeleted: true },
      );
      world.answers.videos = [
        { externalId: 'a', platform: 'tiktok', title: 'New A' },
      ];

      await world.service.fetchAndCacheViralVideos('tiktok');

      expect(world.stored('trendingVideo').map((video) => video.title)).toEqual(
        ['Instagram A', 'Deleted A', 'New A'],
      );
    });

    it('updates only the newest row when a video is stored twice', async () => {
      const row = { externalId: 'a', platform: 'tiktok', title: 'Old' };
      world.addTrend('trendingVideo', row, {
        createdAt: new Date(NOW.getTime() - DAY_MS),
      });
      world.addTrend('trendingVideo', row);
      world.answers.videos = [
        { externalId: 'a', platform: 'tiktok', title: 'Fresh' },
      ];

      await world.service.fetchAndCacheViralVideos('tiktok');

      expect(world.stored('trendingVideo').map((video) => video.title)).toEqual(
        ['Old', 'Fresh'],
      );
    });

    it('stores one row when a video repeats inside a batch', async () => {
      world.answers.videos = ['first', 'second'].map((title) => ({
        externalId: 'a',
        platform: 'tiktok',
        title,
      }));

      await world.service.fetchAndCacheViralVideos('tiktok', 2);

      expect(world.stored('trendingVideo').map((video) => video.title)).toEqual(
        ['second'],
      );
    });

    it('keeps a saved playback copy through a re-scrape and restarts its seven days', async () => {
      world.addTrend('trendingVideo', {
        externalId: 'b',
        platform: 'tiktok',
        playbackExpiresAtMs: Date.now() + 60_000,
        playbackKey: 'assets/trend-playback/b.mp4',
        playbackUrl: 'https://cdn.test/assets/trend-playback/b.mp4',
      });
      world.answers.videos = [
        { externalId: 'b', platform: 'tiktok', title: 'B again' },
      ];

      await world.service.fetchAndCacheViralVideos('tiktok', 1);

      expect(world.stored('trendingVideo')).toMatchObject([
        {
          playbackExpiresAtMs: Date.now() + 7 * DAY_MS,
          playbackKey: 'assets/trend-playback/b.mp4',
          playbackUrl: 'https://cdn.test/assets/trend-playback/b.mp4',
          title: 'B again',
        },
      ]);
    });

    it('does not invent playback fields for a video without a saved copy', async () => {
      world.addTrend('trendingVideo', { externalId: 'b', platform: 'tiktok' });
      world.answers.videos = [{ externalId: 'b', platform: 'tiktok' }];

      await world.service.fetchAndCacheViralVideos('tiktok', 1);

      const [video] = world.stored('trendingVideo');
      expect(video).not.toHaveProperty('playbackUrl');
      expect(video).not.toHaveProperty('playbackExpiresAtMs');
    });

    it('copies a TikTok cover to storage so it outlives the signed link', async () => {
      world.answers.videos = [
        {
          externalId: '7351',
          platform: 'tiktok',
          thumbnailUrl: 'https://p16-sign.tiktokcdn.com/cover.jpeg?x-expires=1',
        },
      ];

      await world.service.fetchAndCacheViralVideos('tiktok', 1);

      expect(world.uploads).toEqual([
        {
          folder: 'trend-thumbnails',
          name: 'tiktok/7351',
          url: 'https://p16-sign.tiktokcdn.com/cover.jpeg?x-expires=1',
        },
      ]);
      expect(world.stored('trendingVideo')).toMatchObject([
        {
          thumbnailStorageKey: 'trend-thumbnails/tiktok/7351',
          thumbnailUrl: 'https://cdn.test/trend-thumbnails/tiktok/7351',
        },
      ]);
    });

    it('reuses the stored cover on a re-scrape', async () => {
      world.addTrend('trendingVideo', {
        externalId: 'b',
        platform: 'tiktok',
        thumbnailStorageKey: 'trend-thumbnails/tiktok/b',
        thumbnailUrl: 'https://cdn.test/trend-thumbnails/tiktok/b',
      });
      world.answers.videos = [
        {
          externalId: 'b',
          platform: 'tiktok',
          thumbnailUrl: 'https://p16-sign.tiktokcdn.com/new.jpeg',
        },
      ];

      await world.service.fetchAndCacheViralVideos('tiktok', 1);

      expect(world.uploads).toEqual([]);
      expect(world.stored('trendingVideo')).toMatchObject([
        { thumbnailUrl: 'https://cdn.test/trend-thumbnails/tiktok/b' },
      ]);
    });

    it('keeps the scraped cover and the video when the copy fails', async () => {
      world.storage.error = new Error('files down');
      world.answers.videos = [
        {
          externalId: 'c',
          platform: 'tiktok',
          thumbnailUrl: 'https://p16-sign.tiktokcdn.com/c.jpeg',
        },
      ];

      await expect(
        world.service.fetchAndCacheViralVideos('tiktok', 1),
      ).resolves.toBe(1);

      const [video] = world.stored('trendingVideo');
      expect(video.thumbnailUrl).toBe('https://p16-sign.tiktokcdn.com/c.jpeg');
      expect(video).not.toHaveProperty('thumbnailStorageKey');
    });

    it('strips NUL bytes and unpaired surrogates, with or without an external id', async () => {
      const loneHigh = String.fromCharCode(0xd83d);
      world.answers.videos = [
        {
          description: `clip\u0000desc ${loneHigh}🔥`,
          externalId: 'vid-dirty',
          title: `title\u0000${loneHigh}`,
        },
        {
          description: `no-id\u0000desc ${loneHigh}`,
          title: 'no-id\u0000title',
        },
      ];

      await expect(
        world.service.fetchAndCacheViralVideos('tiktok', 2),
      ).resolves.toBe(2);

      expect(world.stored('trendingVideo')).toMatchObject([
        { description: 'clipdesc 🔥', title: 'title' },
        {
          description: 'no-iddesc ',
          expiresAt: inDays(4),
          title: 'no-idtitle',
        },
      ]);
    });

    it('stores the other videos when one cannot be written', async () => {
      world.failing.add('trendingVideo.create:bad');
      world.answers.videos = ['bad', 'good'].map((externalId) => ({
        externalId,
        platform: 'tiktok',
      }));

      await expect(
        world.service.fetchAndCacheViralVideos('tiktok', 2),
      ).resolves.toBe(1);

      expect(world.stored('trendingVideo')).toMatchObject([
        { externalId: 'good' },
      ]);
      expect(world.receipts).toMatchObject([{ outcome: 'fallback_available' }]);
    });

    it('records a failed refresh when no video can be written', async () => {
      world.failing.add('trendingVideo.create');
      world.answers.videos = [{ externalId: 'a', platform: 'tiktok' }];

      await expect(
        world.service.fetchAndCacheViralVideos('tiktok', 1),
      ).resolves.toBe(0);

      expect(world.receipts).toMatchObject([
        {
          lastSuccessfulRefreshAt: null,
          outcome: 'fallback_failed',
          reason: 'persistence_failed',
        },
      ]);
    });
  });

  describe('collecting hashtags and sounds', () => {
    it('updates a hashtag it already holds and adds the others', async () => {
      world.addTrend('trendingHashtag', {
        hashtag: '#two',
        platform: 'tiktok',
        postCount: 1,
      });
      world.addTrend('trendingHashtag', {
        hashtag: '#one',
        platform: 'instagram',
        postCount: 1,
      });
      world.answers.hashtags = ['#one', '#two', '#three'].map((hashtag) => ({
        hashtag,
        platform: 'tiktok',
        postCount: 7,
      }));

      await expect(
        world.service.fetchAndCacheHashtags('tiktok', 3),
      ).resolves.toBe(3);

      expect(world.bought).toEqual(['tiktok hashtags 3']);
      expect(
        world
          .stored('trendingHashtag')
          .map(
            ({ hashtag, platform, postCount }) =>
              `${platform} ${hashtag} ${postCount}`,
          ),
      ).toEqual([
        'tiktok #two 7',
        'instagram #one 1',
        'tiktok #one 7',
        'tiktok #three 7',
      ]);
    });

    it('updates a sound it already holds and adds the others', async () => {
      world.addTrend('trendingSound', { soundId: 's2', usageCount: 1 });
      world.answers.sounds = ['s1', 's2', 's3'].map((soundId) => ({
        soundId,
        usageCount: 7,
      }));

      await expect(world.service.fetchAndCacheSounds(3)).resolves.toBe(3);

      expect(
        world
          .stored('trendingSound')
          .map(({ soundId, usageCount }) => `${soundId} ${usageCount}`),
      ).toEqual(['s2 7', 's1 7', 's3 7']);
    });

    it('records an empty refresh as a successful attempt', async () => {
      await world.service.fetchAndCacheHashtags('tiktok');
      await world.service.fetchAndCacheSounds();

      expect(world.receipts).toMatchObject(
        ['hashtags', 'sounds'].map((dataset) => ({
          dataset,
          lastSuccessfulRefreshAt: NOW.toISOString(),
          outcome: 'fallback_empty',
        })),
      );
    });

    it('records a failed refresh when Apify fails', async () => {
      world.answers.hashtags = new Error('blocked');
      world.answers.sounds = new Error('blocked');
      world.answers.videos = new Error('blocked');

      await expect(world.service.fetchAndCacheSounds()).resolves.toBe(0);
      await expect(world.service.fetchAndCacheHashtags('tiktok')).resolves.toBe(
        0,
      );
      await expect(
        world.service.fetchAndCacheViralVideos('tiktok'),
      ).resolves.toBe(0);

      expect(world.receipts).toMatchObject(
        ['sounds', 'hashtags', 'videos'].map((dataset) => ({
          dataset,
          lastSuccessfulRefreshAt: null,
          outcome: 'fallback_failed',
          reason: 'provider_failed',
        })),
      );
    });
  });

  describe('X hashtags', () => {
    const addXTrend = (topic: string, columns: Record<string, unknown> = {}) =>
      world.tables.insert('trend', {
        brandId: null,
        data: { growthRate: 12, mentions: 5400 },
        expiresAt: null,
        isCurrent: true,
        isDeleted: false,
        organizationId: null,
        platform: 'twitter',
        topic,
        viralityScore: 90,
        ...columns,
      });

    it('stores the hashtags among the platform X trends without buying anything', async () => {
      addXTrend('#launchday', {
        createdAt: new Date(NOW.getTime() - DAY_MS),
        viralityScore: 40,
      });
      addXTrend('#LaunchDay');
      addXTrend('#PrivateToATenant', { organizationId: 'org-1' });
      addXTrend('#PrivateToABrand', { brandId: 'brand-1' });
      addXTrend('#Elsewhere', { platform: 'tiktok' });
      addXTrend('#Stale', { expiresAt: new Date(NOW.getTime() - HOUR_MS) });
      addXTrend('#Gone', { isDeleted: true });
      addXTrend('Plain topic');

      await expect(
        world.service.deriveAndCacheTwitterHashtags(12),
      ).resolves.toBe(1);

      expect(world.bought).toEqual([]);
      expect(world.stored('trendingHashtag')).toMatchObject([
        {
          growthRate: 12,
          hashtag: 'LaunchDay',
          platform: 'twitter',
          postCount: 5400,
          postCountScope: 'platform',
          viralityScore: 90,
        },
      ]);
    });

    it('records a successful empty refresh when no X trend is a hashtag', async () => {
      await expect(world.service.deriveAndCacheTwitterHashtags()).resolves.toBe(
        0,
      );

      expect(world.receipts).toMatchObject([
        {
          dataset: 'hashtags',
          lastSuccessfulRefreshAt: NOW.toISOString(),
          outcome: 'native_empty',
          platform: 'twitter',
          reason: 'native_empty',
        },
      ]);
    });
  });

  describe('a paused paid scrape', () => {
    beforeEach(() => {
      world.paused.add('tiktok videos');
      world.paused.add('instagram hashtags');
      world.paused.add('tiktok sounds');
    });

    it('is not bought and writes no receipt', async () => {
      await expect(
        world.service.fetchAndCacheViralVideos('tiktok'),
      ).resolves.toBe(0);
      await expect(
        world.service.fetchAndCacheHashtags('instagram'),
      ).resolves.toBe(0);
      await expect(world.service.fetchAndCacheSounds()).resolves.toBe(0);

      expect(world.bought).toEqual([]);
      expect(world.receipts).toEqual([]);
    });

    it('does not stop other datasets or X hashtags, which cost nothing', async () => {
      await world.service.fetchAndCacheHashtags('tiktok');
      await world.service.deriveAndCacheTwitterHashtags();

      expect(world.bought).toEqual(['tiktok hashtags 12']);
      expect(world.receipts).toMatchObject([
        { dataset: 'hashtags', platform: 'tiktok' },
        { dataset: 'hashtags', platform: 'twitter' },
      ]);
    });
  });

  describe('expiring trends', () => {
    it.each([
      ['markExpiredVideosAsHistorical', 'trending_videos'],
      ['markExpiredHashtagsAsHistorical', 'trending_hashtags'],
      ['markExpiredSoundsAsHistorical', 'trending_sounds'],
    ] as const)(
      '%s flags only the lapsed current rows',
      async (method, table) => {
        world.database.sweptRows = 4;

        await expect(world.service[method]()).resolves.toBe(4);

        expect(world.statements).toHaveLength(1);
        expect(world.statements[0]).toContain(
          `UPDATE "${table}" SET "data" = jsonb_set("data", '{isCurrent}', 'false'::jsonb)`,
        );
        expect(world.statements[0]).toContain(
          'WHERE "isDeleted" = false AND "isCurrent" = true AND "expiresAt" <= CURRENT_TIMESTAMP',
        );
      },
    );

    it('deletes the lapsed playback copies along with expired videos', async () => {
      world.database.sweptRows = 4;
      world.expiredCopies.push({
        id: 'video-1',
        playbackKey: 'assets/trend-playback/1.mp4',
      });

      await world.service.markExpiredVideosAsHistorical();

      expect(world.deletedCopies).toEqual([
        { playbackKey: 'assets/trend-playback/1.mp4' },
      ]);
    });

    it('still reports the expired videos when the copy sweep fails', async () => {
      world.database.sweptRows = 4;
      world.database.sweepError = new Error('database busy');

      await expect(world.service.markExpiredVideosAsHistorical()).resolves.toBe(
        4,
      );
    });
  });
});
