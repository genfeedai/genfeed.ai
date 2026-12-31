import { SocialSourcePlatform } from '@genfeedai/contracts';
import {
  AdsChannel,
  AdsPlatform,
  type AdsResearchItem,
  type ISourcePost,
  type ITrendVideo,
  isProvenAd,
  PROVEN_AD_MIN_DAYS_RUNNING,
  PROVEN_AD_MIN_VERSIONS,
} from '@genfeedai/contracts/interfaces';
import type {
  TrendContentItem,
  TrendSourceClassification,
} from '@props/trends/trends-page.props';
import { describe, expect, it } from 'vitest';
import {
  isObservedTrendContent,
  toDeskItemFromAd,
  toDeskItemFromSourcePost,
  toDeskItemFromTrend,
  toDeskItemFromViralVideo,
} from './desk-items';

function makeTrendItem(
  overrides: Partial<TrendContentItem> = {},
): TrendContentItem {
  return {
    authorHandle: 'builderx',
    contentRank: 1,
    contentType: 'tweet',
    id: 'twitter-source-1',
    matchedTrends: ['#AIAgents'],
    metrics: { likes: 120 },
    platform: 'twitter',
    requiresAuth: false,
    sourcePreviewState: 'live',
    sourceUrl: 'https://x.com/builderx/status/1',
    text: 'AI agents are getting embedded directly into content workflows.',
    title: 'AI agents are getting embedded directly into content workflows',
    trendId: 'twitter-1',
    trendMentions: 20000,
    trendTopic: '#AIAgents',
    trendViralityScore: 90,
    ...overrides,
  } as TrendContentItem;
}

function makeSourcePost(overrides: Partial<ISourcePost> = {}): ISourcePost {
  return {
    authorHandle: 'builder',
    contentType: 'tweet',
    externalId: 'ext-1',
    id: 'post-1',
    mediaUrls: [],
    metrics: { comments: 4, likes: 120, shares: 2, views: 5000 },
    platform: SocialSourcePlatform.TWITTER,
    publishedAt: '2026-08-01T10:00:00.000Z',
    sourceUrl: 'https://x.com/builder/status/1',
    text: 'Agents are eating the content stack.',
    thumbnailUrl: null,
    ...overrides,
  } as ISourcePost;
}

function makeViralVideo(overrides: Partial<ITrendVideo> = {}): ITrendVideo {
  return {
    creatorHandle: 'shortmaker',
    engagementRate: 0.12,
    id: 'video-1',
    likes: 800,
    platform: 'tiktok',
    publishedAt: '2026-08-01T10:00:00.000Z',
    shares: 40,
    title: 'AI shorts are spiking',
    topic: '#ShortFormAI',
    velocity: 5,
    viewCount: 12000,
    viralScore: 87,
    ...overrides,
  } as ITrendVideo;
}

describe('toDeskItemFromTrend', () => {
  it('maps a trend content item into a desk item with a stable key', () => {
    const result = toDeskItemFromTrend(makeTrendItem());

    expect(result.key).toBe('trend:twitter-source-1');
    expect(result.kind).toBe('trend');
    expect(result.source).toBe('trends');
    expect(result.engagement).toBe(120);
    expect(result.virality).toBe(90);
    expect(result.matchedTrends).toEqual(['#AIAgents']);
  });

  it('opens the prefilled remix for a durable-reference item on a prefilled platform', () => {
    const result = toDeskItemFromTrend(
      makeTrendItem({
        platform: 'instagram',
        sourceReferenceId: 'ref-1',
      }),
    );

    expect(result.remixSelector).toEqual({
      kind: 'trend_reference',
      sourceReferenceId: 'ref-1',
      trendId: 'twitter-1',
    });
  });

  it('has no remix selector when there is no durable source reference', () => {
    const result = toDeskItemFromTrend(
      makeTrendItem({ platform: 'instagram', sourceReferenceId: undefined }),
    );

    expect(result.remixSelector).toBeNull();
  });

  it('opens Discovery remix for an X trend with a durable source reference', () => {
    const result = toDeskItemFromTrend(
      makeTrendItem({ platform: 'twitter', sourceReferenceId: 'ref-2' }),
    );

    expect(result.remixSelector).toEqual({
      kind: 'trend_reference',
      sourceReferenceId: 'ref-2',
      trendId: 'twitter-1',
    });
  });

  it('has no remix selector on a non-Discovery platform', () => {
    const result = toDeskItemFromTrend(
      makeTrendItem({ platform: 'reddit', sourceReferenceId: 'ref-2' }),
    );

    expect(result.remixSelector).toBeNull();
  });

  it('computes velocity as engagement per hour elapsed since publishedAt', () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const result = toDeskItemFromTrend(
      makeTrendItem({ metrics: { likes: 200 }, publishedAt: twoHoursAgo }),
    );

    expect(result.velocity).toBeCloseTo(100, 0);
  });

  it('never works out a velocity for YouTube, and keeps its engagement', () => {
    const publishedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const result = toDeskItemFromTrend(
      makeTrendItem({
        metrics: { likes: 200 },
        platform: 'youtube',
        publishedAt,
      }),
    );
    expect(result).toMatchObject({ engagement: 200, velocity: 0 });
  });

  it('returns 0 velocity when publishedAt is missing', () => {
    const result = toDeskItemFromTrend(
      makeTrendItem({ metrics: { likes: 200 }, publishedAt: undefined }),
    );

    expect(result.velocity).toBe(0);
  });
});

describe('toDeskItemFromSourcePost', () => {
  it('maps a source post into a desk item sourced from "following"', () => {
    const result = toDeskItemFromSourcePost(makeSourcePost());

    expect(result.key).toBe('source_post:post-1');
    expect(result.kind).toBe('source_post');
    expect(result.source).toBe('following');
    expect(result.engagement).toBe(4 + 120 + 2 + 5000);
    expect(result.virality).toBe(0);
    expect(result.matchedTrends).toEqual([]);
  });

  it('labels a URL import as imported, not following', () => {
    const result = toDeskItemFromSourcePost(makeSourcePost(), {
      isImportedPost: true,
    });

    expect(result.source).toBe('imported');
    expect(result.authorHandle).toBe('builder');
    expect(result.sourceUrl).toBe('https://x.com/builder/status/1');
    expect(result.remixSelector).toEqual({
      kind: 'source_post',
      sourcePostId: 'post-1',
    });
  });

  it('keeps every image of a multi-image post, and no slides otherwise', () => {
    const urls = [
      'https://cdn.example.com/1.jpg',
      'https://cdn.example.com/2.jpg',
    ];
    const slides = (overrides: Parameters<typeof makeSourcePost>[0]) =>
      toDeskItemFromSourcePost(makeSourcePost(overrides)).mediaUrls;

    expect(slides({ contentType: 'image', mediaUrls: urls })).toEqual(urls);
    expect(
      slides({ contentType: 'image', mediaUrls: [urls[0]] }),
    ).toBeUndefined();
    expect(slides({ contentType: 'reel', mediaUrls: urls })).toBeUndefined();
    expect(
      slides({
        contentType: 'image',
        mediaUrls: [urls[0], 'javascript:alert(1)'],
      }),
    ).toBeUndefined();
    expect(
      slides({
        contentType: 'image',
        mediaUrls: [...urls, 'https://cdn.example.com/3.mp4?sig=1'],
      }),
    ).toEqual(urls);
  });

  it('carries the author avatar and name so the card can show who posted', () => {
    const result = toDeskItemFromSourcePost(
      makeSourcePost({
        authorAvatarUrl: 'https://pbs.twimg.com/profile_images/1/a.jpg',
        authorDisplayName: 'Builder',
      }),
    );

    expect(result.authorAvatarUrl).toBe(
      'https://pbs.twimg.com/profile_images/1/a.jpg',
    );
    expect(result.authorName).toBe('Builder');
  });

  it('opens the prefilled remix on a prefilled platform', () => {
    const result = toDeskItemFromSourcePost(
      makeSourcePost({
        id: 'post-2',
        platform: SocialSourcePlatform.INSTAGRAM,
      }),
    );

    expect(result.remixSelector).toEqual({
      kind: 'source_post',
      sourcePostId: 'post-2',
    });
  });

  it.each([
    SocialSourcePlatform.TWITTER,
    SocialSourcePlatform.LINKEDIN,
    SocialSourcePlatform.THREADS,
  ])('opens Discovery remix for a %s source post', (platform) => {
    const result = toDeskItemFromSourcePost(makeSourcePost({ platform }));

    expect(result.remixSelector).toEqual({
      kind: 'source_post',
      sourcePostId: 'post-1',
    });
  });

  it('normalizes an unrecognized content type to "post"', () => {
    const result = toDeskItemFromSourcePost(
      makeSourcePost({ contentType: 'carousel' }),
    );

    expect(result.contentType).toBe('post');
  });

  it('normalizes a reel content type to "video"', () => {
    const result = toDeskItemFromSourcePost(
      makeSourcePost({ contentType: 'reel' }),
    );

    expect(result.contentType).toBe('video');
  });
});

describe('toDeskItemFromViralVideo', () => {
  it('maps a viral video into a desk item with no remix selector', () => {
    const result = toDeskItemFromViralVideo(makeViralVideo());

    expect(result.key).toBe('viral_video:video-1');
    expect(result.kind).toBe('viral_video');
    expect(result.source).toBe('trends');
    expect(result.contentType).toBe('video');
    expect(result.remixSelector).toBeNull();
    expect(result.virality).toBe(87);
    expect(result.matchedTrends).toEqual(['#ShortFormAI']);
  });

  it('sums the available metrics into engagement', () => {
    const result = toDeskItemFromViralVideo(
      makeViralVideo({ likes: 800, shares: 40, viewCount: 12000 }),
    );

    expect(result.engagement).toBe(800 + 40 + 12000);
  });

  it('uses the last provider sighting as the observed time', () => {
    const result = toDeskItemFromViralVideo(
      makeViralVideo({ lastSeenAt: '2026-12-12T08:00:00.000Z' }),
    );

    expect(result.observedAt).toBe('2026-12-12T08:00:00.000Z');
  });
});

describe('toDeskItemFromAd', () => {
  function makeAd(overrides: Partial<AdsResearchItem> = {}): AdsResearchItem {
    return {
      accountName: 'Acme Running',
      body: 'Zero-drop trainers built for marathon season.',
      channel: AdsChannel.ALL,
      explanation: 'Meta Ad Library creative currently served by Acme Running.',
      firstSeenAt: '2026-11-10T00:00:00.000Z',
      headline: 'Run lighter',
      id: 'ad-perf-1',
      imageUrls: ['https://cdn.example.com/ad.jpg'],
      landingPageUrl: 'https://acme.example.com/shoes',
      longevity: { daysLive: 21, isStillRunning: true, score: 69 },
      metrics: {},
      platform: AdsPlatform.META,
      previewUrl: 'https://cdn.example.com/ad.jpg',
      source: 'public',
      sourceId: 'meta-archive-1',
      sourceLabel: 'Meta Ad Library',
      title: 'Run lighter',
      usagePolicy: 'remix_allowed',
      videoUrls: [],
      ...overrides,
    };
  }

  it('maps a public competitor ad with a public_ad remix selector', () => {
    const result = toDeskItemFromAd(makeAd());

    expect(result.key).toBe('ad:public:ad-perf-1');
    expect(result.kind).toBe('ad');
    expect(result.source).toBe('ads');
    expect(result.platform).toBe(AdsPlatform.META);
    expect(result.authorName).toBe('Acme Running');
    expect(result.contentType).toBe('image');
    expect(result.remixSelector).toEqual({
      adPerformanceId: 'ad-perf-1',
      kind: 'public_ad',
    });
  });

  it('uses the saved_ad remix selector when the ad is already saved', () => {
    const result = toDeskItemFromAd(makeAd({ savedAdId: 'saved-42' }));

    expect(result.remixSelector).toEqual({
      kind: 'saved_ad',
      savedAdId: 'saved-42',
    });
  });

  it('never exposes a remix selector for disclosure-only X ads', () => {
    const result = toDeskItemFromAd(
      makeAd({
        platform: AdsPlatform.X,
        sourceLabel: 'X Ads Repository disclosure',
        usagePolicy: 'disclosure_only',
      }),
    );

    expect(result.remixSelector).toBeNull();
  });
});

describe('cached video identity fallback', () => {
  it('keeps old payloads without database IDs distinct by platform and source', () => {
    const first = toDeskItemFromViralVideo(
      makeViralVideo({ id: undefined, externalId: 'a' } as never),
    );
    const second = toDeskItemFromViralVideo(
      makeViralVideo({ id: undefined, externalId: 'b' } as never),
    );
    expect(first.key).not.toBe(second.key);
  });
});

describe('isObservedTrendContent', () => {
  const classification: TrendSourceClassification = {
    capturedAt: '2026-01-01',
    confidence: 'low',
    freshnessWindowDays: 7,
    intendedUse: 'organic_trend_discovery',
    sourceKind: 'public_platform_reference',
    sourceLabel: 'LinkedIn',
  };
  const seed = makeTrendItem({
    platform: 'linkedin',
    sourcePreviewState: undefined,
    sourceUrl: 'https://www.linkedin.com/company/openai/',
    sourceClassification: classification,
  });
  it('excludes explicit fallback state and generated fallback IDs', () => {
    expect(
      isObservedTrendContent({ ...seed, sourcePreviewState: 'fallback' }),
    ).toBe(false);
    expect(
      isObservedTrendContent(makeTrendItem({ sourcePreviewState: 'fallback' })),
    ).toBe(false);
    expect(
      isObservedTrendContent(makeTrendItem({ id: 'trend-fallback-1' })),
    ).toBe(false);
  });
  it.each(['live', 'empty', undefined] as const)(
    'preserves low-confidence company references with %s preview state',
    (sourcePreviewState) => {
      expect(
        isObservedTrendContent(makeTrendItem({ ...seed, sourcePreviewState })),
      ).toBe(true);
    },
  );
  it("drops the brand's own posts: they are not signals", () => {
    expect(
      isObservedTrendContent(
        makeTrendItem({
          ...seed,
          sourceClassification: {
            ...classification,
            sourceKind: 'owned_brand_reference' as const,
          },
        }),
      ),
    ).toBe(false);
  });

  it.each([
    { sourceUrl: 'https://www.linkedin.com/posts/observed' },
    { sourceUrl: 'https://example.com/company/openai/' },
    { sourceUrl: 'http://www.linkedin.com/company/openai/' },
    { sourceUrl: 'https://www.linkedin.com/company/openai/posts/' },
    { mediaUrl: 'https://media.example/video.mp4' },
    {
      sourceClassification: {
        ...classification,
        confidence: 'medium' as const,
      },
    },
    {
      sourceClassification: {
        ...classification,
        sourceKind: 'manual_curated_reference' as const,
      },
    },
  ])('preserves observed and non-seed content: %o', (overrides) => {
    expect(
      isObservedTrendContent(makeTrendItem({ ...seed, ...overrides })),
    ).toBe(true);
  });
});

describe('durable discovery identity', () => {
  it('collapses an exact saved source reference while keeping similar artwork from distinct sources', async () => {
    const { deduplicateDeskItems, toDeskItemFromTrend } = await import(
      './desk-items'
    );
    const source = {
      id: 'one',
      platform: 'youtube',
      sourceReferenceId: 'ref-1',
      sourceUrl: 'https://youtube.com/watch?v=one',
      matchedTrends: [],
      metrics: {},
      title: 'Same title',
    } as unknown as import('@props/trends/trends-page.props').TrendContentItem;
    const first = toDeskItemFromTrend(source);
    const duplicate = toDeskItemFromTrend({ ...source, id: 'two' });
    const separate = toDeskItemFromTrend({
      ...source,
      id: 'three',
      sourceReferenceId: 'ref-2',
      sourceUrl: 'https://youtube.com/watch?v=two',
    });
    expect(
      deduplicateDeskItems([first, duplicate, separate]).map((item) => item.id),
    ).toEqual(['one', 'three']);
  });
  it('keeps the saved reference and its source facet when the same URL is also a trend', async () => {
    const {
      deduplicateDeskItems,
      toDeskItemFromSourcePost,
      toDeskItemFromTrend,
    } = await import('./desk-items');
    const trend = toDeskItemFromTrend({
      id: 'trend',
      platform: 'youtube',
      sourceUrl: 'https://youtube.com/watch?v=one',
      matchedTrends: [],
    } as unknown as import('@props/trends/trends-page.props').TrendContentItem);
    const saved = toDeskItemFromSourcePost(
      {
        id: 'saved',
        platform: 'youtube',
        contentType: 'video',
        sourceUrl: trend.sourceUrl,
      } as import('@genfeedai/contracts/interfaces').ISourcePost,
      { isImportedPost: true },
    );
    expect(deduplicateDeskItems([trend, saved])).toEqual([saved]);
    expect(saved.source).toBe('imported');
  });
});

describe('proven ads and read date (#12361)', () => {
  const baseAd: AdsResearchItem = {
    accountName: 'Acme Running',
    channel: AdsChannel.ALL,
    explanation: 'Meta Ad Library creative.',
    id: 'ad-1',
    metrics: {},
    platform: AdsPlatform.META,
    source: 'public',
    sourceId: 'meta-1',
    title: 'Spring launch',
  };

  it('marks ads proven at or above PROVEN_AD_MIN_DAYS_RUNNING or PROVEN_AD_MIN_VERSIONS and rejects ads with neither', () => {
    expect(
      isProvenAd({
        longevity: {
          daysLive: PROVEN_AD_MIN_DAYS_RUNNING,
          isStillRunning: true,
          score: 60,
        },
      }),
    ).toBe(true);
    expect(
      isProvenAd({
        longevity: {
          daysLive: PROVEN_AD_MIN_DAYS_RUNNING - 1,
          isStillRunning: true,
          score: 55,
        },
        versionCount: PROVEN_AD_MIN_VERSIONS - 1,
      }),
    ).toBe(false);
    expect(isProvenAd({ versionCount: PROVEN_AD_MIN_VERSIONS })).toBe(true);
    expect(isProvenAd({})).toBe(false);
  });

  it('maps observedAt, daysRunning, versionCount, and isProven onto Desk items', () => {
    const proven = toDeskItemFromAd({
      ...baseAd,
      longevity: { daysLive: 21, isStillRunning: true, score: 70 },
      observedAt: '2026-12-10T00:00:00.000Z',
      versionCount: 4,
    });
    const undated = toDeskItemFromAd(baseAd);

    expect(proven.observedAt).toBe('2026-12-10T00:00:00.000Z');
    expect(proven.daysRunning).toBe(21);
    expect(proven.versionCount).toBe(4);
    expect(proven.isProven).toBe(true);
    expect(undated.observedAt).toBeUndefined();
    expect(undated.daysRunning).toBeUndefined();
    expect(undated.isProven).toBe(false);
  });
});
