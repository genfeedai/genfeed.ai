import type { ResearchCollectionRunner } from '@api/services/research-access/research-collection-runner.service';
import { TIKTOK_AD_LIBRARY_COUNTRIES } from '@genfeedai/integrations/ads';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ApifyAdsService } from './apify-ads.service';

/**
 * Every reason runAdsActor's passthrough allowlist is meant to let through
 * unmasked, instead of logging and re-throwing paid_creative_source_unavailable.
 */
const PASSTHROUGH_COLLECTION_ERROR_CODES = [
  'research_paid_access_required',
  'research_subscription_unverified',
  'research_collection_recovery_pending',
  'research_collection_cost_unverified',
  'research_collection_start_unconfirmed',
  'research_collection_start_unreconciled',
] as const;

/**
 * Input fields each actor publishes, with the values of its enums. Apify
 * refuses a start with an unlisted enum value and silently ignores an unknown
 * field, so a misnamed limit means an unlimited paid run. Read 2026-12-28 from
 * https://api.apify.com/v2/acts/<actor>/builds/default.
 */
const PUBLISHED_ACTOR_INPUTS: Record<
  string,
  Record<string, unknown[] | null>
> = {
  'apify/facebook-ads-scraper': {
    activeStatus: ['', 'active', 'inactive'],
    enrichWithEcommerceData: null,
    includeAboutPage: null,
    isDetailsPerAd: null,
    onlyAdsNewerThan: null,
    onlyAdsOlderThan: null,
    onlyTotal: null,
    resultsLimit: null,
    sorting: ['', 'total_impressions', 'relevancy_monthly_grouped'],
    startUrls: null,
  },
  'lexis-solutions/google-ads-scraper': {
    cookies: null,
    downloadMedia: null,
    maxItems: null,
    proxyConfiguration: null,
    startUrls: null,
  },
  'lexis-solutions/tiktok-ads-scraper': {
    adIds: null,
    adStatus: ['all', 'active', 'inactive'],
    adType: ['all', 'video', 'image'],
    advertiserName: null,
    advertisers: null,
    country: ['all', ...TIKTOK_AD_LIBRARY_COUNTRIES],
    endDate: null,
    maxPages: null,
    proxyConfiguration: null,
    query: null,
    quickSearch: null,
    sortBy: [
      'last_shown_date,desc',
      'last_shown_date,asc',
      'create_time,desc',
      'create_time,asc',
      'impression,desc',
      'impression,asc',
    ],
    startDate: null,
    timezone: null,
  },
};

function findInputProblems(actor: string, input: Record<string, unknown>) {
  const published = PUBLISHED_ACTOR_INPUTS[actor];
  return Object.entries(input).flatMap(([field, value]) => {
    if (!(field in published)) return [`${field} is not a field`];
    const allowed = published[field];
    return allowed && !allowed.includes(value)
      ? [`${field} does not accept ${String(value)}`]
      : [];
  });
}

describe('public archive transports', () => {
  function setup(rows: unknown[] = []) {
    const run = vi.fn().mockResolvedValue(rows);
    const logger = createMockLogger();
    return {
      logger,
      run,
      service: new ApifyAdsService(logger, {
        run,
      } as unknown as ResearchCollectionRunner),
    };
  }
  it('queries every country with bounded totals and Meta advertiser page mode', async () => {
    const { service, run } = setup();
    await service.fetchMetaAdLibraryCreatives({
      query: 'coffee',
      limit: 5,
      countries: ['DE', 'FR', 'GB'],
      organizationId: 'org',
    });
    expect(run).toHaveBeenCalledTimes(3);
    expect(run.mock.calls.map((call) => call[2].resultsLimit)).toEqual([
      2, 2, 1,
    ]);
    expect(
      run.mock.calls.map((call) =>
        new URL(call[2].startUrls[0].url).searchParams.get('country'),
      ),
    ).toEqual(['DE', 'FR', 'GB']);
    await service.fetchMetaAdLibraryCreatives({
      query: '123',
      mode: 'advertiser',
      limit: 5,
      organizationId: 'org',
    });
    expect(run.mock.calls[3][2].startUrls[0].url).toContain(
      'view_all_page_id=123',
    );
  });
  it.each([
    { mode: 'keyword' as const, query: 'example.com' },
    { mode: 'advertiser' as const, query: 'example.com' },
  ])(
    'sends every actor only fields and values it publishes ($mode)',
    async (search) => {
      const { service, run } = setup();
      for (const countries of [undefined, ['DE']]) {
        const params = {
          ...search,
          countries,
          limit: 5,
          mediaType: 'video' as const,
          organizationId: 'org',
        };
        await service.fetchMetaAdLibraryCreatives(params);
        await service.fetchTikTokAdsLibraryCreatives(params);
        await service.fetchGoogleAdsTransparencyCreatives(params);
      }
      expect(run).toHaveBeenCalledTimes(6);
      for (const [, actor, input] of run.mock.calls)
        expect(findInputProblems(actor, input), actor).toEqual([]);
    },
  );
  it('uses documented Google URLs and TikTok library advertiser input', async () => {
    const { service, run } = setup();
    await service.fetchGoogleAdsTransparencyCreatives({
      query: 'example.com',
      limit: 24,
      organizationId: 'org',
    });
    expect(run.mock.calls[0]).toEqual([
      'org',
      'lexis-solutions/google-ads-scraper',
      expect.objectContaining({
        maxItems: 24,
        downloadMedia: false,
        startUrls: [
          {
            url: 'https://adstransparency.google.com/?region=anywhere&domain=example.com',
          },
        ],
      }),
    ]);
    await service.fetchTikTokAdsLibraryCreatives({
      query: 'Example Ltd',
      externalAdvertiserId: '12',
      mode: 'advertiser',
      limit: 24,
      organizationId: 'org',
    });
    expect(run.mock.calls[1][2]).toMatchObject({
      advertiserName: 'Example Ltd',
      country: 'all',
      maxPages: 2,
      quickSearch: false,
    });
  });
  it('requests media filters upstream for Meta and YouTube', async () => {
    const { service, run } = setup();
    await service.fetchMetaAdLibraryCreatives({
      query: 'coffee',
      mediaType: 'image',
      limit: 10,
      organizationId: 'org',
    });
    expect(
      new URL(run.mock.calls[0][2].startUrls[0].url).searchParams.get(
        'media_type',
      ),
    ).toBe('image');
    await service.fetchGoogleAdsTransparencyCreatives({
      query: 'example.com',
      platform: 'youtube',
      mediaType: 'video',
      limit: 10,
      organizationId: 'org',
    });
    const url = new URL(run.mock.calls[1][2].startUrls[0].url);
    expect(url.searchParams.get('format')).toBe('VIDEO');
    expect(url.searchParams.get('platform')).toBe('YOUTUBE');
  });
  it('fails nonempty unknown shapes and provider failures instead of reporting empty', async () => {
    const { service, run } = setup([{ unexpected: true }]);
    await expect(
      service.fetchMetaAdLibraryCreatives({
        query: 'coffee',
        limit: 5,
        organizationId: 'org',
      }),
    ).rejects.toThrow();
    run.mockRejectedValue(new Error('secret'));
    await expect(
      service.fetchMetaAdLibraryCreatives({
        query: 'coffee',
        limit: 5,
        organizationId: 'org',
      }),
    ).rejects.toThrow('paid_creative_source_unavailable');
  });
  it('logs the failing actor, error class and status, never the provider message', async () => {
    const { service, run, logger } = setup([]);
    run.mockRejectedValue(
      Object.assign(new Error('token=abc123'), { statusCode: 402 }),
    );
    await expect(
      service.fetchMetaAdLibraryCreatives({
        query: 'coffee',
        limit: 5,
        organizationId: 'org',
      }),
    ).rejects.toThrow('paid_creative_source_unavailable');
    expect(logger.error).toHaveBeenCalledWith(
      'Paid creative source failed',
      expect.objectContaining({ errorName: 'Error', statusCode: 402 }),
    );
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('abc123');
  });
  it.each([
    ['invalid-input', 'invalid-input'],
    ['Input token=abc123 is wrong', undefined],
  ])('logs the Apify error type %s as %s', async (type, errorType) => {
    const { service, run, logger } = setup();
    run.mockRejectedValue(
      Object.assign(new Error('refused'), {
        response: {
          data: { error: { message: 'token=abc123', type } },
          status: 400,
        },
        status: 400,
      }),
    );
    await expect(
      service.fetchMetaAdLibraryCreatives({
        query: 'coffee',
        limit: 5,
        organizationId: 'org',
      }),
    ).rejects.toThrow('paid_creative_source_unavailable');
    expect(logger.error).toHaveBeenCalledWith(
      'Paid creative source failed',
      expect.objectContaining({ errorType, statusCode: 400 }),
    );
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('abc123');
  });
  it.each(PASSTHROUGH_COLLECTION_ERROR_CODES)(
    'passes through %s instead of masking it as a source outage',
    async (code) => {
      const run = vi
        .fn()
        .mockRejectedValue(new ServiceUnavailableException(code));
      const logger = createMockLogger();
      const service = new ApifyAdsService(logger, {
        run,
      } as unknown as ResearchCollectionRunner);

      await expect(
        service.fetchMetaAdLibraryCreatives({
          query: 'coffee',
          limit: 5,
          organizationId: 'org',
        }),
      ).rejects.toThrow(code);
      expect(logger.error).not.toHaveBeenCalled();
    },
  );
});
