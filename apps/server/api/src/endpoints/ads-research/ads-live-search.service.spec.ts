import type { AdPerformanceService } from '@api/collections/ad-performance/services/ad-performance.service';
import {
  AdsLiveSearchService,
  validateLiveSearchInput,
} from '@api/endpoints/ads-research/ads-live-search.service';
import { ResearchScanLimitReachedException } from '@api/helpers/exceptions/research-scan-limit/research-scan-limit.exception';
import type { CacheService } from '@api/services/cache/cache.service';
import type {
  PaidCreativeProviderAdapter,
  PaidCreativeReadiness,
} from '@api/services/paid-creative-research/interfaces/paid-creative-research.interface';
import type { PaidCreativeProviderRegistry } from '@api/services/paid-creative-research/providers/paid-creative-provider.registry';
import type { ResearchAccessService } from '@api/services/research-access/research-access.service';
import type { ResearchScanService } from '@api/services/research-access/research-scan.service';
import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import type { NormalizedPaidCreativeRecord } from '@genfeedai/integrations/ads';
import type { LoggerService } from '@libs/logger/logger.service';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

const READY_META: PaidCreativeReadiness = {
  available: true,
  blockers: [],
  documentationUrl: 'https://www.facebook.com/ads/library/',
  status: 'available',
};

const BLOCKED_META: PaidCreativeReadiness = {
  available: false,
  blockers: ['paid_creative_apify_token_missing'],
  documentationUrl: 'https://www.facebook.com/ads/library/',
  status: 'unavailable',
};

function buildCreative(
  overrides: Partial<NormalizedPaidCreativeRecord> = {},
): NormalizedPaidCreativeRecord {
  return {
    adFormat: 'VIDEO',
    advertiserHandle: 'glowskin',
    advertiserName: 'Glow Skin Co',
    archiveUrl: 'https://www.facebook.com/ads/library/?id=99887766',
    bodyText: 'Hydrating lip balm made with shea butter.',
    creativeContent: 'Hydrating lip balm made with shea butter.',
    creativeMediaUrls: [
      'https://cdn.example.com/lip-balm.mp4',
      'https://cdn.example.com/lip-balm-thumb.jpg',
    ],
    creativeType: 'video',
    ctaText: 'Shop now',
    dataConfidence: 0.3,
    date: '2026-11-01T00:00:00.000Z',
    externalAccountId: '445566',
    externalAdId: '99887766',
    granularity: 'ad',
    headlineText: 'All-day hydration',
    imageUrls: ['https://cdn.example.com/lip-balm-thumb.jpg'],
    isHalted: false,
    landingPageUrl: 'https://glowskin.example.com/lip-balm',
    performanceScore: null,
    platform: 'meta',
    presentationStartDate: '2026-11-01T00:00:00.000Z',
    targetingCountries: ['US'],
    targetingCriteria: ['INSTAGRAM', 'FACEBOOK'],
    usagePolicy: 'remix_allowed',
    videoUrls: ['https://cdn.example.com/lip-balm.mp4'],
    ...overrides,
  };
}

function buildHarness(readiness: PaidCreativeReadiness = READY_META) {
  const adapter = {
    fetchCreatives: vi.fn().mockResolvedValue([buildCreative()]),
    getReadiness: vi.fn().mockResolvedValue(readiness),
    provider: 'meta_ads_library',
  };
  const adPerformanceService = {
    upsertBatchAtomic: vi.fn(async (records: Record<string, unknown>[]) =>
      records.map((record, index) => ({
        ...record,
        id: `public-ad-${index + 1}`,
      })),
    ),
  };
  const cacheService = {
    claimOnce: vi.fn().mockResolvedValue('claimed'),
    del: vi.fn().mockResolvedValue(true),
  };
  const loggerService = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const providerRegistry = {
    resolve: vi
      .fn()
      .mockReturnValue(adapter as unknown as PaidCreativeProviderAdapter),
  };
  const researchAccessService = {
    decide: vi
      .fn()
      .mockResolvedValue({ isAllowed: true, reason: 'active_paid' }),
  };
  const researchScanService = {
    runScan: vi.fn((_input: unknown, run: () => Promise<unknown>) => run()),
  };

  const service = new AdsLiveSearchService(
    adPerformanceService as unknown as AdPerformanceService,
    cacheService as unknown as CacheService,
    loggerService as unknown as LoggerService,
    providerRegistry as unknown as PaidCreativeProviderRegistry,
    researchAccessService as unknown as ResearchAccessService,
    researchScanService as unknown as ResearchScanService,
  );

  return {
    adapter,
    adPerformanceService,
    cacheService,
    loggerService,
    providerRegistry,
    researchAccessService,
    researchScanService,
    service,
  };
}

describe('AdsLiveSearchService', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('runs a gated live Meta keyword search, persists into the discovery corpus, and returns stable public IDs', async () => {
    const harness = buildHarness();

    const result = await harness.service.search('org-1', {
      brandId: 'brand-1',
      countries: ['us'],
      keyword: '  lip balm  ',
      limit: 5,
      mediaType: 'video',
      platform: AdsPlatform.META,
    });

    expect(harness.researchAccessService.decide).toHaveBeenCalledWith('org-1');
    expect(harness.adapter.getReadiness).toHaveBeenCalledWith('org-1');
    expect(harness.cacheService.claimOnce).toHaveBeenCalledWith(
      expect.stringMatching(/^ads-live-search:cooldown:v1:[a-f0-9]{64}$/),
      300,
    );
    expect(harness.researchScanService.runScan).toHaveBeenCalledWith(
      {
        library: 'ads',
        organizationId: 'org-1',
        subjectKey: expect.stringMatching(/^keyword:meta:[a-f0-9]{24}$/),
      },
      expect.any(Function),
    );
    expect(harness.adapter.fetchCreatives).toHaveBeenCalledWith({
      countries: ['US'],
      limit: 5,
      mediaType: 'video',
      mode: 'keyword',
      organizationId: 'org-1',
      platform: 'meta',
      query: 'lip balm',
    });

    const persistedRows =
      harness.adPerformanceService.upsertBatchAtomic.mock.calls[0][0];
    expect(persistedRows).toHaveLength(1);
    expect(persistedRows[0]).toMatchObject({
      adPlatform: 'meta',
      brandId: 'brand-1',
      discoveryQuery: 'lip balm',
      externalAccountId: '445566',
      externalAdId: '99887766',
      organizationId: 'org-1',
      researchFreshnessState: 'fresh',
      researchSnapshotKey: 'discovery:meta',
      researchSource: 'meta_ads_library',
      scope: 'organization',
    });

    expect(result).toMatchObject({
      countries: ['US'],
      documentationUrl: 'https://www.facebook.com/ads/library/',
      mediaType: 'video',
      platform: 'meta',
      query: 'lip balm',
      resultCount: 1,
      status: 'ready',
    });
    expect(result.ads).toEqual([
      {
        advertiser: {
          handle: 'glowskin',
          id: '445566',
          name: 'Glow Skin Co',
        },
        archiveUrl: 'https://www.facebook.com/ads/library/?id=99887766',
        countries: ['US'],
        cta: 'Shop now',
        endedAt: undefined,
        externalAdId: '99887766',
        headline: 'All-day hydration',
        id: 'public-ad-1',
        imageUrls: ['https://cdn.example.com/lip-balm-thumb.jpg'],
        isActive: true,
        landingPageUrl: 'https://glowskin.example.com/lip-balm',
        mediaType: 'video',
        mediaUrls: [
          'https://cdn.example.com/lip-balm.mp4',
          'https://cdn.example.com/lip-balm-thumb.jpg',
        ],
        observedAt: expect.any(String),
        platform: 'meta',
        source: 'public',
        startedAt: '2026-11-01T00:00:00.000Z',
        text: 'Hydrating lip balm made with shea butter.',
        thumbnailUrl: 'https://cdn.example.com/lip-balm-thumb.jpg',
        videoUrls: ['https://cdn.example.com/lip-balm.mp4'],
      },
    ]);
  });

  it('supports live TikTok keyword searches for EEA/UK/CH countries', async () => {
    const harness = buildHarness({
      available: true,
      blockers: [],
      documentationUrl: 'https://library.tiktok.com/ads',
      status: 'available',
    });
    harness.adapter.fetchCreatives.mockResolvedValue([
      buildCreative({
        archiveUrl: undefined,
        externalAccountId: 'tt-acct',
        externalAdId: 'tt-ad-1',
        platform: 'tiktok',
        targetingCountries: ['FR'],
      }),
    ]);

    const result = await harness.service.search('org-1', {
      countries: ['fr'],
      keyword: 'lip balm',
      platform: AdsPlatform.TIKTOK,
    });

    expect(result.status).toBe('ready');
    expect(result.ads[0]).toMatchObject({
      archiveUrl: 'https://library.tiktok.com/ads/detail/tt-ad-1',
      id: 'public-ad-1',
      platform: 'tiktok',
      source: 'public',
    });
    expect(
      harness.adPerformanceService.upsertBatchAtomic.mock.calls[0][0][0],
    ).toMatchObject({
      adPlatform: 'tiktok',
      researchSnapshotKey: 'discovery:tiktok',
      researchSource: 'tiktok_ads_library',
    });
  });

  it('explains unsupported platforms without consuming a cooldown or scan', async () => {
    const harness = buildHarness({
      available: true,
      blockers: [],
      documentationUrl: 'https://adstransparency.google.com/',
      status: 'available',
    });

    const google = await harness.service.search('org-1', {
      keyword: 'lip balm',
      platform: AdsPlatform.GOOGLE,
    });
    expect(google).toMatchObject({
      ads: [],
      reason: 'paid_creative_keyword_search_unsupported',
      resultCount: 0,
      status: 'unsupported',
    });

    const xResult = await harness.service.search('org-1', {
      keyword: 'lip balm',
      platform: AdsPlatform.X,
    });
    expect(xResult).toMatchObject({
      ads: [],
      reason: 'paid_creative_platform_unsupported',
      resultCount: 0,
      status: 'unsupported',
    });

    const unknown = await harness.service.search('org-1', {
      keyword: 'lip balm',
      platform: 'linkedin',
    });
    expect(unknown).toMatchObject({
      ads: [],
      reason: 'paid_creative_platform_unsupported',
      resultCount: 0,
      status: 'unsupported',
    });

    expect(harness.cacheService.claimOnce).not.toHaveBeenCalled();
    expect(harness.researchScanService.runScan).not.toHaveBeenCalled();
    expect(harness.adapter.fetchCreatives).not.toHaveBeenCalled();
  });

  it('returns an explicit blocker when neither Vexqo nor Apify is configured', async () => {
    const harness = buildHarness(BLOCKED_META);

    const result = await harness.service.search('org-1', {
      keyword: 'lip balm',
    });

    expect(result).toMatchObject({
      ads: [],
      reason: 'paid_creative_apify_token_missing',
      reasonMessage: expect.stringContaining('Vexqo'),
      resultCount: 0,
      status: 'unavailable',
    });
    expect(harness.cacheService.claimOnce).not.toHaveBeenCalled();
    expect(harness.researchScanService.runScan).not.toHaveBeenCalled();
  });

  it('fails closed when subscription access cannot be verified', async () => {
    const harness = buildHarness();
    harness.researchAccessService.decide.mockResolvedValue({
      isAllowed: false,
      reason: 'research_subscription_unverified',
    });

    const result = await harness.service.search('org-1', {
      keyword: 'lip balm',
    });

    expect(result).toMatchObject({
      ads: [],
      reason: 'research_subscription_unverified',
      resultCount: 0,
      status: 'unavailable',
    });
    expect(harness.adapter.getReadiness).not.toHaveBeenCalled();
    expect(harness.researchScanService.runScan).not.toHaveBeenCalled();
  });

  it('refuses repeated identical searches during the cooldown window with 429', async () => {
    const harness = buildHarness();
    harness.cacheService.claimOnce.mockResolvedValue('duplicate');

    let caught: unknown;
    try {
      await harness.service.search('org-1', { keyword: 'lip balm' });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(HttpException);
    expect((caught as HttpException).getStatus()).toBe(
      HttpStatus.TOO_MANY_REQUESTS,
    );
    expect(harness.researchScanService.runScan).not.toHaveBeenCalled();
    expect(harness.adapter.fetchCreatives).not.toHaveBeenCalled();
  });

  it('returns research_scan_limit_reached with nextScanAt and releases cooldown when scan quota is exhausted', async () => {
    const harness = buildHarness();
    harness.researchScanService.runScan.mockRejectedValue(
      new ResearchScanLimitReachedException({
        hasPlan: false,
        library: 'ads',
        limit: { maxScans: 1, windowMs: 7 * 24 * 60 * 60 * 1000 },
        nextAvailableAt: new Date('2026-12-20T12:00:00.000Z'),
      }),
    );

    const result = await harness.service.search('org-1', {
      keyword: 'lip balm',
    });

    expect(result).toMatchObject({
      ads: [],
      nextScanAt: '2026-12-20T12:00:00.000Z',
      reason: 'research_scan_limit_reached',
      resultCount: 0,
      status: 'unavailable',
    });
    expect(harness.cacheService.del).toHaveBeenCalledWith(
      expect.stringMatching(/^ads-live-search:cooldown:v1:/),
    );
    expect(harness.adapter.fetchCreatives).not.toHaveBeenCalled();
  });

  it('surfaces paid-access and unreconciled-start provider errors without leaking raw error text', async () => {
    const harness = buildHarness();
    harness.adapter.fetchCreatives.mockRejectedValueOnce(
      new ServiceUnavailableException('research_paid_access_required'),
    );

    const paidBlocked = await harness.service.search('org-1', {
      keyword: 'lip balm',
    });
    expect(paidBlocked).toMatchObject({
      ads: [],
      reason: 'research_paid_access_required',
      status: 'unavailable',
    });

    harness.adapter.fetchCreatives.mockRejectedValueOnce(
      new Error('upstream token secret-abc rejected'),
    );
    const genericFailure = await harness.service.search('org-1', {
      keyword: 'face wash',
    });
    expect(genericFailure).toMatchObject({
      ads: [],
      reason: 'paid_creative_source_unavailable',
      status: 'unavailable',
    });
    expect(genericFailure.reasonMessage).not.toContain('secret-abc');
  });

  it('filters by mediaType, deduplicates externalAdId, and reports empty cleanly', async () => {
    const harness = buildHarness();
    harness.adapter.fetchCreatives.mockResolvedValue([
      buildCreative({ externalAdId: 'vid-1' }),
      buildCreative({ externalAdId: 'vid-1' }),
      buildCreative({
        adFormat: 'IMAGE',
        creativeMediaUrls: ['https://cdn.example.com/still.jpg'],
        creativeType: 'image',
        externalAdId: 'img-1',
        imageUrls: ['https://cdn.example.com/still.jpg'],
        videoUrls: [],
      }),
      buildCreative({
        adFormat: 'TEXT',
        creativeMediaUrls: [],
        creativeType: 'text',
        externalAdId: 'txt-1',
        imageUrls: [],
        videoUrls: [],
      }),
    ]);

    const onlyImages = await harness.service.search('org-1', {
      keyword: 'lip balm',
      mediaType: 'image',
    });
    expect(onlyImages.status).toBe('ready');
    expect(onlyImages.ads.map((ad) => ad.externalAdId)).toEqual(['img-1']);

    harness.adapter.fetchCreatives.mockResolvedValue([]);
    const empty = await harness.service.search('org-1', {
      keyword: 'rare-niche',
    });
    expect(empty).toMatchObject({
      ads: [],
      reason: 'no_matching_ads',
      resultCount: 0,
      status: 'empty',
    });
    expect(
      harness.adPerformanceService.upsertBatchAtomic,
    ).toHaveBeenCalledTimes(1);
  });

  it('never returns unpersisted ad IDs when corpus persistence fails', async () => {
    const harness = buildHarness();
    harness.adPerformanceService.upsertBatchAtomic.mockRejectedValue(
      new Error('db write conflict'),
    );

    const result = await harness.service.search('org-1', {
      keyword: 'lip balm',
    });

    expect(result).toMatchObject({
      ads: [],
      reason: 'paid_creative_snapshot_write_failed',
      resultCount: 0,
      status: 'unavailable',
    });
  });

  it('validates keyword length, limit cap, country codes, and TikTok region bounds', () => {
    expect(
      validateLiveSearchInput({ keyword: 'lip balm', countries: ['us', 'gb'] }),
    ).toMatchObject({
      countries: ['GB', 'US'],
      keyword: 'lip balm',
      limit: 10,
      mediaType: 'visual',
      platform: 'meta',
    });

    for (const invalid of [
      { keyword: 'a' },
      { keyword: 'x'.repeat(101) },
      { keyword: 'lip balm', limit: 0 },
      { keyword: 'lip balm', limit: 21 },
      { keyword: 'lip balm', limit: 1, countries: ['US', 'GB'] },
      { keyword: 'lip balm', countries: ['ZZ'] },
      { keyword: 'lip balm', countries: ['US', 'GB', 'DE', 'FR'] },
      { keyword: 'lip balm', platform: 'tiktok', countries: ['US'] },
      { keyword: 'lip balm', mediaType: 'text' as never },
    ]) {
      expect(() => validateLiveSearchInput(invalid)).toThrow(
        BadRequestException,
      );
    }
  });
});
