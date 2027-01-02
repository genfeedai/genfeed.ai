import type { AdPerformanceDocument } from '@api/collections/ad-performance/schemas/ad-performance.schema';
import {
  buildAdsResearchAdPack,
  buildAdsResearchExplanation,
  mapConnectedResearchItem,
  normalizeAdsResearchPlatform,
  resolveAdsItemLongevity,
} from '@api/endpoints/ads-research/ads-research-presentation.util';
import {
  AdsChannel,
  AdsPlatform,
  isAdsResearchPlatform,
} from '@genfeedai/contracts/interfaces';
import type { AdsResearchDetail } from '@genfeedai/contracts/interfaces/integrations/ads-research.interface';
import { describe, expect, it, vi } from 'vitest';

const connectedInput: Parameters<typeof mapConnectedResearchItem>[0] = {
  adAccountId: 'account-1',
  credentialId: 'credential-1',
  platform: AdsPlatform.TIKTOK,
  sourceId: 'ad-1',
};

function detail(overrides: Partial<AdsResearchDetail> = {}): AdsResearchDetail {
  return {
    channel: AdsChannel.ALL,
    creative: {},
    explanation: 'Example creative',
    id: 'ad-1',
    metrics: {},
    platform: AdsPlatform.META,
    source: 'public',
    sourceId: 'source-1',
    title: 'Example ad',
    ...overrides,
  };
}

describe('normalizeAdsResearchPlatform', () => {
  it.each([
    [' META ', AdsPlatform.META],
    ['facebook', AdsPlatform.META],
    ['meta_ads', AdsPlatform.META],
    [' GOOGLE ', AdsPlatform.GOOGLE],
    ['google_ads', AdsPlatform.GOOGLE],
    ['google-ads', AdsPlatform.GOOGLE],
    ['tiktok', AdsPlatform.TIKTOK],
    [' TIKTOK_ADS ', AdsPlatform.TIKTOK],
    ['x', AdsPlatform.X],
    ['x_ads', AdsPlatform.X],
    [' TWITTER ', AdsPlatform.X],
  ])('maps stored platform %s to %s', (stored, expected) => {
    expect(normalizeAdsResearchPlatform(stored)).toBe(expected);
  });

  it('preserves an unknown storage value verbatim', () => {
    expect(normalizeAdsResearchPlatform(' Future_Platform ')).toBe(
      ' Future_Platform ',
    );
  });
});

describe('mapConnectedResearchItem', () => {
  it('keeps absent metrics and creative absent while retaining account identity', () => {
    const item = mapConnectedResearchItem(connectedInput);

    expect(item).toMatchObject({
      accountId: 'account-1',
      accountName: 'Connected TikTok Ads account',
      adAccountId: 'account-1',
      channel: AdsChannel.ALL,
      credentialId: 'credential-1',
      id: 'connected:tiktok:ad-1',
      imageUrls: [],
      metricLabel: 'performance',
      patternSummary: [],
      source: 'my_accounts',
      sourceId: 'ad-1',
      title: 'Connected ad',
      videoUrls: [],
    });
    expect(item.previewUrl).toBeUndefined();
    expect(item.metricValue).toBeUndefined();
    expect(
      Object.values(item.metrics).every((value) => value === undefined),
    ).toBe(true);
  });

  it('carries measured zeros, creative and the selected display metric without substitution', () => {
    const item = mapConnectedResearchItem({
      ...connectedInput,
      ad: {
        adSetId: 'ad-set-1',
        creative: {
          body: 'Offer proof',
          callToAction: 'Shop now',
          imageUrl: 'https://media.example/creative.jpg',
          linkUrl: 'https://shop.example/offer',
          title: 'A clear promise',
        },
        id: 'ad-1',
        name: 'Provider name',
        platform: AdsPlatform.TIKTOK,
        status: 'ACTIVE',
      },
      insightMetric: 'ctr',
      loginCustomerId: 'manager-1',
      metricValue: 0,
      name: 'Selected name',
      topInsights: {
        clicks: 0,
        conversions: 0,
        cpc: 0,
        cpm: 0,
        ctr: 0,
        dateStart: '2026-10-01',
        dateStop: '2026-10-02',
        impressions: 0,
        revenue: 0,
        roas: 0,
        spend: 0,
      },
    });

    expect(item).toMatchObject({
      body: 'Offer proof',
      cta: 'Shop now',
      headline: 'A clear promise',
      imageUrls: ['https://media.example/creative.jpg'],
      landingPageUrl: 'https://shop.example/offer',
      loginCustomerId: 'manager-1',
      metricLabel: 'ctr',
      metricValue: 0,
      previewUrl: 'https://media.example/creative.jpg',
      status: 'ACTIVE',
      title: 'Selected name',
    });
    expect(item.metrics).toEqual({
      clicks: 0,
      conversions: 0,
      cpc: 0,
      cpm: 0,
      ctr: 0,
      impressions: 0,
      performanceScore: 0,
      revenue: 0,
      roas: 0,
      spend: 0,
    });
  });

  it.each([
    [undefined, 'video-1', AdsChannel.YOUTUBE],
    [AdsChannel.ALL, 'video-1', AdsChannel.YOUTUBE],
    [AdsChannel.DISPLAY, 'video-1', AdsChannel.DISPLAY],
    [AdsChannel.SEARCH, 'video-1', AdsChannel.SEARCH],
    [undefined, undefined, AdsChannel.SEARCH],
  ])(
    'resolves Google channel %s with video %s to %s',
    (channel, videoId, expectedChannel) => {
      const item = mapConnectedResearchItem({
        ...connectedInput,
        ad: {
          adSetId: 'set-1',
          creative: { videoId },
          id: 'ad-1',
          name: 'Provider name',
          platform: AdsPlatform.GOOGLE,
          status: 'PAUSED',
        },
        channel,
        platform: AdsPlatform.GOOGLE,
      });

      expect(item.channel).toBe(expectedChannel);
      expect(item.title).toBe('Provider name');
      expect(item.previewUrl).toBe(
        videoId ? 'https://www.youtube.com/watch?v=video-1' : undefined,
      );
      expect(item.videoUrls).toEqual(
        videoId ? ['https://www.youtube.com/watch?v=video-1'] : [],
      );
    },
  );

  it.each([AdsPlatform.GOOGLE, AdsPlatform.TIKTOK] as const)(
    'prefers the image preview on %s and limits YouTube URLs to Google',
    (platform) => {
      const item = mapConnectedResearchItem({
        ...connectedInput,
        ad: {
          adSetId: 'set-1',
          creative: {
            imageUrl: 'https://media.example/thumbnail.jpg',
            videoId: 'video-1',
          },
          id: 'ad-1',
          name: '',
          platform,
          status: 'PAUSED',
        },
        channel: AdsChannel.DISPLAY,
        insightMetric: '',
        name: '',
        platform,
      });

      expect(item.previewUrl).toBe('https://media.example/thumbnail.jpg');
      expect(item.title).toBe('Connected ad');
      expect(item.metricLabel).toBe('performance');
      expect(item.videoUrls).toEqual(
        platform === AdsPlatform.GOOGLE
          ? ['https://www.youtube.com/watch?v=video-1']
          : [],
      );
      expect(item.channel).toBe(
        platform === AdsPlatform.GOOGLE ? AdsChannel.DISPLAY : AdsChannel.ALL,
      );
    },
  );
});

describe('mapConnectedResearchItem explanation', () => {
  const insights = {
    clicks: 40,
    cpc: 2.25,
    cpm: 75,
    ctr: 3.33,
    dateStart: '2026-12-01',
    dateStop: '2026-12-31',
    impressions: 1200,
    spend: 90,
  };
  const zeros = {
    ...insights,
    clicks: 0,
    cpc: 0,
    cpm: 0,
    ctr: 0,
    impressions: 0,
    spend: 0,
  };
  const platforms = Object.values(AdsPlatform).filter(isAdsResearchPlatform);
  const explain = (
    overrides: Partial<Parameters<typeof mapConnectedResearchItem>[0]>,
  ) =>
    mapConnectedResearchItem({ ...connectedInput, ...overrides }).explanation;
  const ad = (status: string, platform: AdsPlatform = AdsPlatform.META) => ({
    adSetId: 'set-1',
    id: 'ad-1',
    name: 'Ad',
    platform,
    status,
  });

  it.each(platforms)(
    'claims no performance on %s without results',
    (platform) => {
      const zero = explain({ metricValue: 0, platform, topInsights: zeros });
      const missing = explain({ platform, topInsights: undefined });

      expect(zero).toContain('no reported results');
      expect(missing).toContain('results are not available here');
      expect(`${zero} ${missing}`).not.toContain('performing well');
    },
  );

  it.each(platforms)(
    'claims performance on %s when it paid back',
    (platform) => {
      expect(
        explain({
          ad: ad('ACTIVE', platform),
          platform,
          topInsights: { ...insights, roas: 2.4 },
        }),
      ).toMatch(
        /^This ad is performing well in .*returned 2\.40x its ad spend\./,
      );
    },
  );

  it('says a paused Google campaign with no results is paused', () => {
    const item = mapConnectedResearchItem({
      ...connectedInput,
      metricValue: 0,
      platform: AdsPlatform.GOOGLE,
      status: 'PAUSED',
      topInsights: zeros,
    });

    expect(item.status).toBe('PAUSED');
    expect(item.explanation).toBe(
      'This campaign is paused in your connected Google Ads account. It has no reported results, so there is nothing to judge its performance on yet.',
    );
  });

  it.each([
    ['PAUSED', 'is paused'],
    ['DISABLE', 'is paused'],
    ['ARCHIVED', 'is no longer running'],
    ['REMOVED', 'is no longer running'],
  ])('never says a %s ad performs well now', (status, expected) => {
    const text = explain({
      ad: ad(status),
      topInsights: { ...insights, roas: 2.4 },
    });

    expect(text).toContain(expected);
    expect(text).toContain('returned 2.40x its ad spend');
    expect(text).not.toContain('performing well');
  });

  it.each([undefined, 0, 0.5, 1])(
    'shows delivery without a verdict when ROAS is %s',
    (roas) => {
      const text = explain({
        ad: ad('ACTIVE'),
        topInsights: { ...insights, roas },
      });

      expect(text).toContain('1,200 impressions and 40 clicks');
      expect(text).toContain('do not show that it performs well');
      expect(text).not.toContain('performing well');
    },
  );
});

describe('buildAdsResearchAdPack', () => {
  it('keeps fallback copy and a review-required campaign recipe', () => {
    const pack = buildAdsResearchAdPack({ ad: detail() });

    expect(pack.cta).toBe('Learn more');
    expect(pack.headlines).toEqual([
      'your brand: Main angle',
      'Why your niche buyers switch to your brand',
      'your brand without the usual your niche friction',
    ]);
    expect(pack.primaryText).toBe(
      'Strong proof-based ad copy\n\nAdapt this around your brand, make the offer concrete for your niche, and tie every line back to the conversions goal.',
    );
    expect(pack.campaignRecipe).toEqual({
      budgetStrategy:
        'Start with a paused daily budget and test 2-3 placement clusters before scale.',
      channel: AdsChannel.ALL,
      objective: 'Conversions',
      placements: ['Facebook Feed', 'Instagram Feed', 'Stories'],
      platform: AdsPlatform.META,
      reviewStatus: 'review_required',
    });
    expect(pack.assetCreativeBrief).not.toContain('BRAND HARNESS');
  });

  it('uses caller overrides, trimmed source copy and harness notes in both briefs', () => {
    const pack = buildAdsResearchAdPack({
      ad: detail({
        body: '  Proof from the source  ',
        campaignObjective: 'Traffic',
        channel: AdsChannel.SEARCH,
        cta: '  Try it  ',
        headline: '  Winning promise  ',
        industry: 'source niche',
        platform: AdsPlatform.GOOGLE,
      }),
      brandName: 'Example Brand',
      channel: AdsChannel.YOUTUBE,
      harnessNotes: 'Use verified evidence.',
      industry: 'fitness',
      objective: 'Leads',
    });

    expect(pack.headlines[0]).toBe('Example Brand: Winning promise');
    expect(pack.cta).toBe('Try it');
    expect(pack.primaryText).toBe(
      'Proof from the source\n\nAdapt this around Example Brand, make the offer concrete for fitness, and tie every line back to the leads goal.\n\nBRAND HARNESS:\nUse verified evidence.',
    );
    expect(pack.assetCreativeBrief).toContain(
      'Build a Google Ads creative for Example Brand in fitness.',
    );
    expect(
      pack.assetCreativeBrief.endsWith(
        '\n\nBRAND HARNESS:\nUse verified evidence.',
      ),
    ).toBe(true);
    expect(pack.campaignRecipe).toMatchObject({
      channel: AdsChannel.YOUTUBE,
      objective: 'Leads',
      placements: ['YouTube In-Feed', 'YouTube Shorts'],
      reviewStatus: 'review_required',
    });
    expect(pack.targetingNotes).toContain('Target fitness audiences');
  });

  it.each([
    [AdsChannel.ALL, ['Google Search']],
    [AdsChannel.SEARCH, ['Google Search']],
    [AdsChannel.DISPLAY, ['Display Network']],
    [AdsChannel.YOUTUBE, ['YouTube In-Feed', 'YouTube Shorts']],
  ])('retains Google placements for %s', (channel, placements) => {
    const pack = buildAdsResearchAdPack({
      ad: detail({
        campaignObjective: 'Traffic',
        channel,
        industry: 'education',
        platform: AdsPlatform.GOOGLE,
      }),
    });

    expect(pack.campaignRecipe).toMatchObject({
      budgetStrategy:
        'Start with a paused daily budget and validate search intent before scale.',
      channel,
      objective: 'Traffic',
      placements,
    });
    expect(pack.headlines[1]).toBe('Why education buyers switch to your brand');
  });
});

describe('buildAdsResearchExplanation', () => {
  it('retains signal precision and pattern order in the explanation', () => {
    expect(
      buildAdsResearchExplanation({
        ctr: 1.236,
        industry: 'fitness',
        patterns: [{ label: 'Proof' }, { label: 'Offer' }],
        platform: AdsPlatform.META,
        roas: 2.345,
      }),
    ).toBe(
      'This Meta Ads ad in the fitness niche reports a 1.24% CTR and 2.35x ROAS. Patterns to reuse from similar ads: Proof, Offer.',
    );
  });

  it.each([undefined, 0, -1, Number.NaN])(
    'omits absent or non-positive signals: %s',
    (signal) => {
      expect(
        buildAdsResearchExplanation({
          ctr: signal,
          patterns: [],
          platform: AdsPlatform.X,
          roas: signal,
        }),
      ).toBe('This X Ads ad has no reported CTR or ROAS.');
    },
  );
});

describe('resolveAdsItemLongevity (#12361)', () => {
  function snapshotRow(
    overrides: Partial<AdPerformanceDocument>,
  ): AdPerformanceDocument {
    return {
      adPlatform: 'meta',
      conversionRate: null,
      cpc: null,
      ctaText: null,
      ctr: null,
      date: null,
      externalAccountId: 'acct-1',
      externalAdId: 'ad-1',
      externalAdSetId: null,
      externalCampaignId: null,
      granularity: 'ad',
      headlineText: null,
      id: 'perf-1',
      identityKey: 'meta:ad-1',
      industry: null,
      organizationId: 'org-1',
      performanceScore: null,
      roas: null,
      scope: 'organization',
      spend: null,
      ...overrides,
    } as AdPerformanceDocument;
  }

  it('measures days running from presentationStartDate to researchObservedAt, not wall-clock today', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-01T12:00:00.000Z'));

    try {
      const longevity = resolveAdsItemLongevity(
        snapshotRow({
          presentationStartDate: '2026-06-01T00:00:00.000Z',
          researchObservedAt: new Date('2026-06-11T00:00:00.000Z'),
        }),
      );

      expect(longevity?.daysLive).toBe(10);
      expect(longevity?.isStillRunning).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns undefined when researchObservedAt and a past presentationEndDate are both absent', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-01T12:00:00.000Z'));

    try {
      const longevity = resolveAdsItemLongevity(
        snapshotRow({
          presentationStartDate: '2026-06-01T00:00:00.000Z',
        }),
      );

      expect(longevity).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('measures up to presentationEndDate when the ad ended without researchObservedAt', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-01T12:00:00.000Z'));

    try {
      const longevity = resolveAdsItemLongevity(
        snapshotRow({
          presentationEndDate: '2026-06-21T00:00:00.000Z',
          presentationStartDate: '2026-06-01T00:00:00.000Z',
        }),
      );

      expect(longevity?.daysLive).toBe(20);
      expect(longevity?.isStillRunning).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
