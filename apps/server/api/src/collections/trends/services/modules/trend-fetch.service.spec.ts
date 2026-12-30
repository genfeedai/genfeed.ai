import { createTrendFetchWorld } from '@api/collections/trends/services/modules/trend-fetch.world.testing';
import {
  captureTrendRefreshEvidence,
  recordTrendProviderOutcome,
} from '@api/collections/trends/utils/trend-refresh-evidence.util';
import {
  InstagramHashtagAccessError,
  InstagramHashtagBudgetError,
} from '@api/services/integrations/instagram/services/instagram-hashtag-search.service';
import { LinkedInTrendResolverService } from '@api/services/integrations/linkedin/services/linkedin-trend-resolver.service';
import { runtimeSettingsMock } from '@api-test/helpers/runtime-settings.mock';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2026-03-10T12:00:00.000Z');
const HOUR_SECONDS = 60 * 60;

const trend = (platform: string, topic?: string) => ({
  growthRate: 10,
  mentions: 500,
  metadata: {},
  platform,
  topic,
});

const xTrend = {
  growthRate: 55,
  mentions: 9000,
  topic: '#XTrend',
  url: 'https://twitter.com/i/trends/1',
};

const youtubeTrend = {
  channelTitle: 'Creator',
  commentCount: 50,
  id: 'youtube-1',
  likeCount: 950,
  tags: ['ai'],
  title: 'Native YouTube topic',
  url: 'https://www.youtube.com/watch?v=youtube-1',
  viewCount: 10000,
};

const grokTrend = (topic: string, context: string) => ({
  contentAngle: 'Cover the live reactions',
  context,
  growthRate: 84,
  hashtags: [topic],
  mentions: 54000,
  topic,
});

describe('TrendFetchService', () => {
  let world: ReturnType<typeof createTrendFetchWorld>;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    world = createTrendFetchWorld();
  });

  afterEach(() => vi.useRealTimers());

  /** Runs a scheduled refresh of the named platforms. */
  const refresh = (
    platforms: string[],
    scope: { brandId?: string; organizationId?: string } = {},
    allowApifyFallback?: boolean,
  ) =>
    world.service.fetchAndCacheTrends(
      scope.organizationId,
      scope.brandId,
      undefined,
      {
        platforms,
        ...(allowApifyFallback === undefined ? {} : { allowApifyFallback }),
      },
    );
  const BRAND = { brandId: 'brand-1', organizationId: 'org-1' };

  describe('scoped YouTube discovery', () => {
    it('searches the keywords the brand saved, with no global fallback', async () => {
      world.addBrand('org-1', 'brand-1', {
        keywords: ['AI agents', ' ', 'content automation'],
      });

      await world.service.fetchPlatformTrends('youtube', 'org-1', 'brand-1');

      expect(world.calls).toEqual([
        {
          args: ['US', 20, 'AI agents|content automation'],
          provider: 'youtube',
        },
      ]);
    });

    it('searches words of the brand description when no keywords are saved', async () => {
      world.addBrand(
        'org-1',
        'brand-1',
        null,
        'The AI video tool for your creators, and video teams',
      );

      await world.service.fetchPlatformTrends('youtube', 'org-1', 'brand-1');

      expect(world.calls[0].args).toEqual([
        'US',
        20,
        'ai video tool creators teams',
      ]);
    });

    it('asks nothing for a brand of another organization', async () => {
      world.addBrand('org-2', 'brand-1', { keywords: ['private keyword'] });

      await expect(
        world.service.fetchPlatformTrends('youtube', 'org-1', 'brand-1'),
      ).resolves.toEqual([]);
      expect(world.calls).toEqual([]);
    });

    it('reads the whole chart for a global request', async () => {
      world.answers.youtube = [youtubeTrend];

      const [result] = await world.service.fetchPlatformTrends('youtube');

      expect(world.calls[0].args).toEqual(['US', 20]);
      expect(result).toMatchObject({
        growthRate: 10,
        mentions: 10000,
        metadata: {
          provider: 'youtube-data-api-v3',
          source: 'native-api',
          videoUrl: 'https://www.youtube.com/watch?v=youtube-1',
        },
        platform: 'youtube',
        topic: 'Native YouTube topic',
      });
    });
  });

  describe('X trends', () => {
    it('takes the official X trends over Grok and Apify', async () => {
      world.answers.x = [xTrend];

      await expect(world.service.fetchTwitterTrends()).resolves.toEqual([
        {
          growthRate: 55,
          mentions: 9000,
          metadata: {
            source: 'x-api',
            url: 'https://twitter.com/i/trends/1',
          },
          platform: 'twitter',
          topic: '#XTrend',
        },
      ]);
      expect(world.asked()).toEqual(['x']);
      expect(world.cached.size).toBe(0);
    });

    it('asks Grok when X has no signal and drops stale topics', async () => {
      world.answers.grok = [
        grokTrend(
          '#Olympics2024',
          'Fans discuss the opening ceremony from 2024',
        ),
        grokTrend('#AIAgents', 'Creators react to today’s AI release'),
      ];

      const result = await world.service.fetchTwitterTrends();

      expect(result.map((item) => item.topic)).toEqual(['#AIAgents']);
      expect(result[0].metadata).toMatchObject({ source: 'grok-4' });
      expect(world.asked()).toEqual(['x', 'grok']);
    });

    it.each([
      {
        answer: [
          grokTrend(
            '#Olympics2024',
            'Highlights from the completed 2024 Olympics event',
          ),
        ],
        grok: 'has only stale topics',
      },
      { answer: [], grok: 'has nothing' },
      { answer: new Error('Grok 402'), grok: 'fails' },
    ])('buys the Apify scrape when Grok $grok', async ({ answer }) => {
      world.answers.grok = answer;
      world.answers.apifyTwitter = [trend('twitter', '#AIAgents')];

      await expect(world.service.fetchTwitterTrends()).resolves.toEqual([
        trend('twitter', '#AIAgents'),
      ]);
      expect(world.calls.at(-1)).toEqual({
        args: [{ limit: 20 }],
        provider: 'apifyTwitter',
      });
    });

    it('buys nothing when the paid fallback is not allowed', async () => {
      await expect(
        world.service.fetchTwitterTrends('org-1', 'brand-1', false),
      ).resolves.toEqual([]);
      expect(world.asked()).toEqual(['x']);
    });

    it('answers nothing when Grok and Apify both fail', async () => {
      world.answers.grok = new Error('Grok 402');
      world.answers.apifyTwitter = new Error('blocked');

      await expect(world.service.fetchTwitterTrends()).resolves.toEqual([]);
    });

    it('caches personalized trends for 15 minutes and does not ask again', async () => {
      world.answers.x = [xTrend];

      const first = await world.service.fetchTwitterTrends('org-1', 'brand-1');
      const second = await world.service.fetchTwitterTrends('org-1', 'brand-1');
      await world.service.fetchTwitterTrends('org-2', 'brand-1');

      expect(second).toEqual(first);
      expect(world.asked()).toEqual(['x', 'x']);
      const [entry] = world.cached.values();
      expect(entry).toMatchObject({
        tags: [
          'trends',
          'trends:twitter',
          'trends:twitter:org-1',
          'trends:twitter:brand-1',
        ],
        ttl: 15 * 60,
      });
    });

    it('shares no organization-wide cache with a brand-limited execution', async () => {
      world.answers.x = [xTrend];
      await world.service.fetchTwitterTrends('org-1');
      await world.service.fetchPlatformTrends('pinterest', 'org-1', 'brand-1');
      const keys = [...world.cached.keys()];
      world.calls.length = 0;

      await runWithBrandLimit(['brand-2'], async () => {
        await world.service.fetchTwitterTrends('org-1');
        await world.service.fetchPlatformTrends(
          'pinterest',
          'org-1',
          'brand-1',
        );
      });

      expect(world.asked()).toEqual(['x', 'pinterest']);
      expect([...world.cached.keys()]).toEqual(keys);
    });
  });

  describe('LinkedIn', () => {
    it('keeps the live topics as trends', async () => {
      world.answers.linkedin = [
        {
          growthRate: 72,
          mentions: 6,
          metadata: { source: 'public-scrape' },
          topic: '#ai',
        },
      ];

      await expect(
        world.service.fetchLinkedInTrends('org-1', 'brand-1'),
      ).resolves.toEqual([
        {
          growthRate: 72,
          mentions: 6,
          metadata: { source: 'public-scrape' },
          platform: 'linkedin',
          topic: '#ai',
        },
      ]);
      expect(world.calls[0].args).toEqual(['org-1', 'brand-1']);
    });

    describe('from public pages', () => {
      let pages: Array<{ recentPosts: string[]; sourceUrl: string }>;

      beforeEach(() => {
        pages = [];
        const resolver = new LinkedInTrendResolverService(
          {
            scrapeLinkedIn: async () => {
              const page = pages.shift();
              if (page) return page;
              throw Object.assign(
                new Error('Failed to fetch LinkedIn page: 403'),
                { status: 403 },
              );
            },
          } as unknown as ConstructorParameters<
            typeof LinkedInTrendResolverService
          >[0],
          runtimeSettingsMock({ get: () => undefined }),
          world.logger,
        );
        world.hooks.linkedin = (organizationId, brandId) =>
          resolver.resolve(
            organizationId as string | undefined,
            brandId as string | undefined,
          );
      });

      it('records a failed refresh when every source is blocked', async () => {
        await expect(refresh(['linkedin'], BRAND, false)).resolves.toEqual([]);

        expect(world.receipts).toMatchObject([
          {
            lastSuccessfulRefreshAt: null,
            outcome: 'native_failed',
            platform: 'linkedin',
            reason: 'access_required',
          },
        ]);
      });

      it('records a successful refresh when only some sources fail', async () => {
        pages.push({
          recentPosts: [
            'We are seeing strong momentum around #AI and enterprise adoption.',
            'Builders are shipping new workflows for #AI teams.',
          ],
          sourceUrl: 'https://www.linkedin.com/company/openai/',
        });

        await refresh(['linkedin'], BRAND, false);

        expect(world.receipts).toMatchObject([
          {
            lastSuccessfulRefreshAt: NOW.toISOString(),
            outcome: 'native_available',
            platform: 'linkedin',
          },
        ]);
        expect(world.trends().length).toBeGreaterThan(0);
      });
    });
  });

  describe('native-first platforms', () => {
    it('reads the connected TikTok account of a brand', async () => {
      world.answers.tiktok = [
        {
          growthRate: 18,
          mentions: 12_000,
          metadata: { videoId: 'video-1' },
          topic: '#native-tiktok',
        },
      ];

      const [result] = await world.service.fetchPlatformTrends(
        'tiktok',
        'org-1',
        'brand-1',
      );

      expect(world.calls).toEqual([
        { args: ['org-1', 'brand-1'], provider: 'tiktok' },
      ]);
      expect(result).toMatchObject({
        metadata: {
          provider: 'tiktok-api',
          source: 'native-api',
          videoId: 'video-1',
        },
        platform: 'tiktok',
        topic: '#native-tiktok',
      });
    });

    it('reads no global TikTok trends and starts no scraper run', async () => {
      await expect(
        world.service.fetchPlatformTrends('tiktok'),
      ).resolves.toEqual([]);
      expect(world.calls).toEqual([]);
    });

    it('takes the Instagram account signals before Apify', async () => {
      world.addBrand('org-1', 'brand-1');
      world.answers.instagram = [
        { growthRate: 12, mentions: 900, topic: '#native-instagram' },
      ];

      const [result] = await world.service.fetchPlatformTrends(
        'instagram',
        'org-1',
        'brand-1',
      );

      expect(world.asked()).toEqual(['instagram']);
      expect(result).toMatchObject({
        metadata: {
          provider: 'instagram-graph-api',
          source: 'native-api',
        },
        topic: '#native-instagram',
      });
    });

    it('previews the media of the official hashtag search, without asking Apify', async () => {
      world.addBrand('org-1', 'brand-1', {
        hashtags: ['#Coffee'],
        keywords: [],
      });
      world.answers.hashtagSearch = [
        {
          hashtag: 'coffee',
          items: [
            {
              caption: 'Morning pour',
              commentsCount: 4,
              id: 'media-1',
              likeCount: 96,
              mediaType: 'IMAGE',
              mediaUrl: 'https://cdn.example/1.jpg',
              permalink: 'https://www.instagram.com/p/abc/',
              timestamp: '2026-11-22T08:00:00+0000',
            },
            {
              commentsCount: 1,
              id: 'media-2',
              likeCount: 9,
              mediaType: 'CAROUSEL_ALBUM',
              permalink: 'https://www.instagram.com/p/def/',
            },
          ],
        },
      ];

      const result = await world.service.fetchPlatformTrends(
        'instagram',
        'org-1',
        'brand-1',
      );

      expect(world.calls).toEqual([
        {
          args: ['org-1', 'brand-1', ['#Coffee']],
          provider: 'hashtagSearch',
        },
      ]);
      expect(result).toMatchObject([
        {
          mentions: 110,
          metadata: {
            provider: 'instagram-hashtag-search',
            sourcePreviewState: 'live',
          },
          platform: 'instagram',
          topic: '#coffee',
        },
      ]);
      expect(result[0].metadata?.sourcePreviewCache).toEqual([
        {
          contentType: 'image',
          id: 'media-1',
          mediaUrl: 'https://cdn.example/1.jpg',
          metrics: { comments: 4, likes: 96 },
          platform: 'instagram',
          publishedAt: '2026-11-22T08:00:00+0000',
          sourceUrl: 'https://www.instagram.com/p/abc/',
          text: 'Morning pour',
          thumbnailUrl: 'https://cdn.example/1.jpg',
        },
        {
          // No media_url: the permalink alone, and no thumbnail.
          contentType: 'image',
          id: 'media-2',
          metrics: { comments: 1, likes: 9 },
          platform: 'instagram',
          sourceUrl: 'https://www.instagram.com/p/def/',
        },
      ]);
    });

    it.each([
      {
        error: new InstagramHashtagBudgetError(),
        reason: 'budget_exhausted',
        when: 'the week budget is spent',
      },
      {
        error: new InstagramHashtagAccessError(),
        reason: 'access_required',
        when: 'the app lacks Public Content Access',
      },
    ])(
      'records an unhealthy source and buys nothing when $when',
      async ({ error, reason }) => {
        world.addBrand('org-1', 'brand-1', { hashtags: ['coffee'] });
        world.answers.hashtagSearch = error;

        const { evidence, result } = await captureTrendRefreshEvidence(() =>
          world.service.fetchPlatformTrends('instagram', 'org-1', 'brand-1', {
            allowApifyFallback: false,
          }),
        );

        expect(result).toEqual([]);
        expect(world.asked()).toEqual(['hashtagSearch']);
        expect(evidence).toMatchObject([
          {
            lastSuccessfulRefreshAt: null,
            outcome: 'native_failed',
            platform: 'instagram',
            reason,
          },
        ]);
      },
    );

    it('maps Reddit posts to topics', async () => {
      world.answers.reddit = [
        {
          author: 'creator',
          commentCount: 80,
          createdAt: '2026-03-01T08:00:00Z',
          score: 1500,
          subreddit: 'technology',
          title: 'Native Reddit topic',
          upvoteRatio: 0.96,
          url: 'https://www.reddit.com/r/technology/comments/reddit-1',
        },
      ];

      const result = await world.service.fetchPlatformTrends(
        'reddit',
        'org-1',
        'brand-1',
      );

      expect(world.calls[0].args).toEqual(['org-1', 'brand-1', 20]);
      expect(result).toMatchObject([
        {
          growthRate: 96,
          mentions: 1500,
          metadata: { provider: 'reddit-api', source: 'native-api' },
          platform: 'reddit',
          topic: 'Native Reddit topic',
        },
      ]);
    });

    it('takes the latest Pinterest point as the mention count', async () => {
      world.answers.pinterest = [
        {
          keyword: 'summer nails',
          monthlyGrowth: 100,
          timeSeries: { '2026-02-24': 87, '2026-02-17': 71 },
          weeklyGrowth: 30,
          yearlyGrowth: 10,
        },
      ];

      const result = await world.service.fetchPlatformTrends(
        'pinterest',
        'org-1',
        'brand-1',
      );

      expect(world.calls[0].args).toEqual(['org-1', 'brand-1', 'US', 20]);
      expect(result).toMatchObject([
        {
          growthRate: 30,
          mentions: 87,
          platform: 'pinterest',
          topic: 'summer nails',
        },
      ]);
    });

    it.each(['reddit', 'pinterest'])(
      'answers nothing when %s has no signal or fails',
      async (platform) => {
        await expect(
          world.service.fetchPlatformTrends(platform, 'org-1', 'brand-1'),
        ).resolves.toEqual([]);

        world.answers[platform] = new Error('unavailable');
        await expect(
          world.service.fetchPlatformTrends(platform),
        ).resolves.toEqual([]);
      },
    );

    it('answers nothing for an unknown platform', async () => {
      await expect(
        world.service.fetchPlatformTrends('myspace'),
      ).resolves.toEqual([]);
      expect(world.calls).toEqual([]);
    });
  });

  describe('paid scrape and cache cost', () => {
    const SHARED_KEY = 'trends:apify-fallback:instagram';

    it('shares one Apify scrape across organizations for six hours', async () => {
      world.answers.apifyInstagram = [trend('instagram', '#shared')];
      await world.service.fetchPlatformTrends('instagram');
      world.calls.length = 0;

      await expect(
        world.service.fetchPlatformTrends('instagram', 'org-2', 'brand-2'),
      ).resolves.toMatchObject([{ topic: '#shared' }]);

      expect(world.asked()).not.toContain('apifyInstagram');
      expect(world.cached.get(SHARED_KEY)?.ttl).toBe(6 * HOUR_SECONDS);
    });

    it('keeps an empty Apify result for one hour', async () => {
      await world.service.fetchPlatformTrends('instagram');

      expect(world.cached.get(SHARED_KEY)?.ttl).toBe(HOUR_SECONDS);
    });

    it('does not share a failed Apify scrape', async () => {
      world.answers.apifyInstagram = new Error('Apify unavailable');

      await world.service.fetchPlatformTrends('instagram');

      expect(world.cached.has(SHARED_KEY)).toBe(false);
    });

    it('does not buy a paused scrape, records no receipt and shares nothing', async () => {
      world.paused.add('instagram trends');

      await refresh(['instagram']);

      expect(world.calls).toEqual([]);
      expect(world.receipts).toEqual([]);
      expect(world.cached.has(SHARED_KEY)).toBe(false);
    });

    it('keeps a global result six hours, a scoped one an hour and an empty one 15 minutes', async () => {
      world.answers.youtube = [youtubeTrend];
      world.answers.pinterest = [
        { keyword: 'nails', timeSeries: {}, weeklyGrowth: 1 },
      ];

      await world.service.fetchPlatformTrends('youtube');
      await world.service.fetchPlatformTrends('pinterest', 'org-1', 'brand-1');
      await world.service.fetchPlatformTrends('tiktok');

      expect(world.cached.get('trends:global:youtube')?.ttl).toBe(
        6 * HOUR_SECONDS,
      );
      expect(
        world.cached.get('trends:scoped:pinterest:org-1:brand-1'),
      ).toMatchObject({
        tags: [
          'trends',
          'trends:pinterest',
          'trends:org:org-1',
          'trends:brand:brand-1',
        ],
        ttl: HOUR_SECONDS,
      });
      expect(world.cached.get('trends:global:tiktok')?.ttl).toBe(15 * 60);
    });

    it('serves a scoped request from its own cache without reading the account again', async () => {
      world.answers.tiktok = [{ topic: '#cached' }];
      await world.service.fetchPlatformTrends('tiktok', 'org-1', 'brand-1');

      await expect(
        world.service.fetchPlatformTrends('tiktok', 'org-1', 'brand-1'),
      ).resolves.toMatchObject([{ topic: '#cached' }]);
      await world.service.fetchPlatformTrends('tiktok', 'org-2', 'brand-1');

      expect(world.asked()).toEqual(['tiktok', 'tiktok']);
    });

    it('caches a native failure so it is not retried on every call', async () => {
      world.answers.reddit = new Error('Reddit unavailable');

      await world.service.fetchPlatformTrends('reddit');
      await world.service.fetchPlatformTrends('reddit');

      expect(world.asked()).toEqual(['reddit']);
      expect(world.cached.get('trends:global:reddit')).toMatchObject({
        ttl: 15 * 60,
        value: [],
      });
    });
  });

  describe('storing a refresh', () => {
    it('stores each provider trend for the brand with its score', async () => {
      world.answers.tiktok = [
        {
          growthRate: 81,
          mentions: 42500,
          metadata: { sampleContent: 'Creators are remixing AI video demos.' },
          topic: 'AI video remix',
        },
      ];

      const result = await world.service.fetchAndCacheTrends(
        'org-1',
        'brand-1',
        () => 93,
        { platforms: ['tiktok'] },
      );

      expect(world.trends()).toMatchObject([
        {
          brandId: 'brand-1',
          data: { growthRate: 81, mentions: 42500 },
          isCurrent: true,
          organizationId: 'org-1',
          platform: 'tiktok',
          requiresAuth: true,
          topic: 'AI video remix',
          viralityScore: 93,
        },
      ]);
      expect(result).toMatchObject([
        {
          brandId: 'brand-1',
          mentions: 42500,
          organizationId: 'org-1',
          topic: 'AI video remix',
          viralityScore: 93,
        },
      ]);
      expect(world.recordedFor).toEqual(['org-1']);
    });

    it('stores a global trend under no organization and keeps it for days', async () => {
      world.answers.youtube = [youtubeTrend];

      await refresh(['youtube']);

      const [stored] = world.trends();
      expect(stored).toMatchObject({
        brandId: null,
        organizationId: null,
        requiresAuth: false,
      });
      expect((stored.expiresAt as Date).getTime() - NOW.getTime()).toBe(
        4 * 24 * HOUR_SECONDS * 1000,
      );
      expect(world.recordedFor).toEqual([null]);
    });

    it('skips rows without a topic and saves the rest of the batch', async () => {
      world.answers.apifyInstagram = [
        trend('instagram', 'reels'),
        trend('instagram'),
        trend('instagram', '  '),
        trend('instagram', 'fitness'),
      ];

      const result = await refresh(['instagram']);

      expect(result.map((item) => item.topic)).toEqual(['reels', 'fitness']);
      expect(world.trends()).toHaveLength(2);
      expect(world.receipts).toMatchObject([
        { outcome: 'fallback_available', platform: 'instagram' },
      ]);
    });

    it('records a persistence failure when no row has a topic', async () => {
      world.answers.apifyInstagram = [
        trend('instagram'),
        trend('instagram', ' '),
      ];

      await expect(refresh(['instagram'])).resolves.toEqual([]);

      expect(world.trends()).toEqual([]);
      expect(world.receipts).toMatchObject([
        {
          lastSuccessfulRefreshAt: null,
          outcome: 'fallback_failed',
          reason: 'persistence_failed',
        },
      ]);
    });

    it('keeps the rest of the batch when one row cannot be saved', async () => {
      world.unsavable.add('broken');
      world.answers.apifyInstagram = ['reels', 'broken', 'fitness'].map(
        (topic) => trend('instagram', topic),
      );

      await refresh(['instagram']);

      expect(world.trends().map((row) => row.topic)).toEqual([
        'reels',
        'fitness',
      ]);
      expect(world.receipts).toMatchObject([
        {
          lastSuccessfulRefreshAt: NOW.toISOString(),
          outcome: 'fallback_available',
        },
      ]);
    });

    it('records a persistence failure when nothing can be saved', async () => {
      world.unsavable.add('Native YouTube topic');
      world.answers.youtube = [youtubeTrend];

      await refresh(['youtube']);

      expect(world.receipts).toMatchObject([
        {
          lastSuccessfulRefreshAt: null,
          outcome: 'native_failed',
          reason: 'persistence_failed',
        },
      ]);
    });
  });

  describe('refresh receipts', () => {
    it.each([
      {
        answer: [youtubeTrend],
        isSuccess: true,
        outcome: 'native_available',
      },
      { answer: [], isSuccess: true, outcome: 'native_empty' },
      {
        answer: new Error('Bearer secret-provider-token'),
        isSuccess: false,
        outcome: 'native_failed',
      },
    ])(
      'writes a scoped $outcome receipt without provider secrets',
      async ({ answer, isSuccess, outcome }) => {
        world.addBrand('org-1', 'brand-1');
        world.answers.youtube = answer;

        await refresh(['youtube'], BRAND, false);

        expect(world.receipts).toMatchObject([
          {
            dataset: 'trends',
            lastAttemptAt: NOW.toISOString(),
            outcome,
            platform: 'youtube',
            scope: 'scoped',
          },
        ]);
        expect(world.receipts[0].lastSuccessfulRefreshAt).toBe(
          isSuccess ? NOW.toISOString() : null,
        );
        expect(JSON.stringify(world.receipts)).not.toContain(
          'secret-provider-token',
        );
      },
    );

    it('records a completed empty refresh for a brand with nothing to search YouTube for', async () => {
      world.addBrand('org-1', 'brand-1', null, '');

      await refresh(['youtube'], BRAND, false);

      expect(world.calls).toEqual([]);
      expect(world.receipts).toMatchObject([
        {
          lastSuccessfulRefreshAt: NOW.toISOString(),
          outcome: 'native_empty',
          platform: 'youtube',
          reason: 'native_empty',
          scope: 'scoped',
        },
      ]);
    });

    it.each(['reddit', 'youtube'])(
      'records a global %s miss as a native failure, never a fallback',
      async (platform) => {
        world.answers[platform] = new Error('native provider unavailable');

        await expect(refresh([platform])).resolves.toEqual([]);

        expect(world.receipts).toMatchObject([
          {
            lastSuccessfulRefreshAt: null,
            outcome: 'native_failed',
            platform,
          },
        ]);
      },
    );

    it.each([
      { outcome: 'native_failed' as const, reason: 'native_failed' as const },
      {
        outcome: 'native_empty' as const,
        reason: 'native_unavailable' as const,
      },
    ])(
      'does not count a swallowed $reason as a successful refresh',
      async ({ outcome, reason }) => {
        world.addBrand('org-1', 'brand-1');
        world.hooks.youtube = async () => {
          recordTrendProviderOutcome(outcome, reason);
          return [];
        };

        await refresh(['youtube'], BRAND, false);

        expect(world.receipts).toMatchObject([
          { lastSuccessfulRefreshAt: null, outcome, reason },
        ]);
      },
    );

    it('writes no new attempt when the result is already cached', async () => {
      await refresh(['youtube']);
      world.receipts.length = 0;
      world.calls.length = 0;

      await refresh(['youtube']);

      expect(world.calls).toEqual([]);
      expect(world.receipts).toEqual([]);
    });

    describe.each(['twitter', 'instagram'])(
      'global %s Apify fallback',
      (platform) => {
        const source =
          platform === 'twitter' ? 'apifyTwitter' : 'apifyInstagram';

        it('records a failure when Apify throws', async () => {
          world.answers[source] = new Error('Apify actor run failed');

          await refresh([platform]);

          expect(world.receipts).toMatchObject([
            {
              lastSuccessfulRefreshAt: null,
              outcome: 'fallback_failed',
              platform,
              reason: 'provider_failed',
            },
          ]);
        });

        it('records an empty result when Apify has no trends', async () => {
          await refresh([platform]);

          expect(world.receipts).toMatchObject([
            { outcome: 'fallback_empty', platform },
          ]);
        });
      },
    );
  });
});
