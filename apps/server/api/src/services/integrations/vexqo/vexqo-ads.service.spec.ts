import type { ByokService } from '@api/services/byok/byok.service';
import type { ApifyAdsService } from '@api/services/integrations/apify/services/modules/apify-ads.service';
import { MetaAdLibraryProvider } from '@api/services/paid-creative-research/providers/meta-ad-library.provider';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';
import type { HttpService } from '@nestjs/axios';
import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { VexqoAdsService } from './vexqo-ads.service';

function response(ids: string[], next?: string) {
  return {
    data: {
      ads: ids.map((id) => ({
        ad_archive_id: id,
        page_id: '123',
        creatives: [
          {
            source: 'snapshot',
            text: `Ad ${id}`,
            videos: ['https://cdn.example/video?id=1'],
          },
        ],
      })),
      search_information: {
        ads_returned: ids.length,
        has_more: Boolean(next),
        next_cursor: next ?? null,
        refused_requests: 0,
      },
      // Must never follow a provider-supplied URL with the credential attached.
      links: { next: 'https://untrusted.example/collect' },
    },
  };
}

function setup() {
  const http = { get: vi.fn().mockReturnValue(of(response(['1']))) };
  const byok = {
    lookupApiKey: vi.fn(async (org: string) =>
      org === 'enabled-org' ? { apiKey: 'fixture-key' } : undefined,
    ),
    incrementUsage: vi.fn().mockResolvedValue(undefined),
  };
  const logger = { warn: vi.fn() };
  const service = new VexqoAdsService(
    http as unknown as HttpService,
    byok as unknown as ByokService,
    logger as unknown as LoggerService,
  );
  const apify = {
    fetchMetaAdLibraryCreatives: vi
      .fn()
      .mockResolvedValue([{ externalAdId: 'apify-fixture' }]),
  };
  const provider = new MetaAdLibraryProvider(
    apify as unknown as ApifyAdsService,
    { get: () => undefined } as unknown as ConfigService,
    service,
  );
  return { http, byok, service, provider, apify, logger };
}

describe('Vexqo BYOK Meta research', () => {
  it('selects Vexqo only for the organization with an enabled, entitled key', async () => {
    const { provider, http } = setup();
    expect(await provider.getReadiness('enabled-org')).toMatchObject({
      available: true,
      blockers: [],
    });
    expect(await provider.getReadiness('other-org')).toMatchObject({
      available: false,
    });
    expect(
      (
        await provider.fetchCreatives({
          organizationId: 'other-org',
          query: 'coffee',
          limit: 3,
        })
      )[0].externalAdId,
    ).toBe('apify-fixture');
    expect(http.get.mock.calls).toHaveLength(0);
    expect(
      (
        await provider.fetchCreatives({
          organizationId: 'enabled-org',
          query: 'coffee',
          limit: 3,
        })
      )[0],
    ).toMatchObject({
      externalAdId: '1',
      bodyText: 'Ad 1',
      videoUrls: ['https://cdn.example/video?id=1'],
    });
  });

  it('returns an empty successful result without falling back to Apify', async () => {
    const { provider, http, apify } = setup();
    http.get.mockReturnValue(of(response([])));
    expect(
      await provider.fetchCreatives({
        organizationId: 'enabled-org',
        query: 'coffee',
        limit: 3,
      }),
    ).toEqual([]);
    expect(apify.fetchMetaAdLibraryCreatives.mock.calls).toHaveLength(0);
  });

  it('encodes keywords, pages on the fixed origin and deduplicates library IDs', async () => {
    const { service, http } = setup();
    http.get
      .mockReturnValueOnce(of(response(['1'], 'opaque+/=&')))
      .mockReturnValueOnce(of(response(['1', '2'])));
    const rows = await service.fetchCreatives({
      organizationId: 'enabled-org',
      query: 'coffee & tea',
      limit: 3,
      countries: ['us'],
      mediaType: 'video',
    });
    expect(rows?.map((row) => row.externalAdId)).toEqual(['1', '2']);
    const requests = http.get.mock.calls.map(([url, options]) => ({
      url: new URL(url),
      options,
    }));
    expect(requests.map(({ url }) => url.origin)).toEqual([
      'https://api.vexqo.dev',
      'https://api.vexqo.dev',
    ]);
    expect(Object.fromEntries(requests[0].url.searchParams)).toEqual({
      q: 'coffee & tea',
      country: 'US',
      limit: '3',
      view: 'compact',
      media_type: 'video',
      active_status: 'all',
    });
    expect(requests[1].url.searchParams.get('cursor')).toBe('opaque+/=&');
    expect(requests[0].options).toEqual({
      headers: { 'X-API-Key': 'fixture-key' },
      timeout: 120000,
      maxRedirects: 0,
    });
    expect(rows?.[0].targetingCountries).toBeUndefined();
  });

  it('scopes advertiser requests by page ID and bounds countries and totals', async () => {
    const { service, http } = setup();
    http.get
      .mockReturnValueOnce(of(response(['1', '2'])))
      .mockReturnValueOnce(of(response(['2', '3'])))
      .mockReturnValueOnce(of(response(['4', '5'])));
    const rows = await service.fetchCreatives({
      organizationId: 'enabled-org',
      query: 'Example Sports',
      externalAdvertiserId: '123',
      mode: 'advertiser',
      limit: 5,
      countries: ['US', 'US', 'DE', 'FR', 'GB'],
    });
    expect(rows?.map((row) => row.externalAdId)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
    ]);
    expect(
      http.get.mock.calls.map(([url]) =>
        Object.fromEntries(new URL(url).searchParams),
      ),
    ).toEqual([
      expect.objectContaining({ page_id: '123', country: 'US', limit: '2' }),
      expect.objectContaining({ page_id: '123', country: 'DE', limit: '2' }),
      expect.objectContaining({ page_id: '123', country: 'FR', limit: '2' }),
    ]);
    expect(
      http.get.mock.calls.every(([url]) => !new URL(url).searchParams.has('q')),
    ).toBe(true);
  });

  it.each([401, 402, 429, 500])(
    'surfaces HTTP %i without retry, credential leakage or Apify fallback',
    async (status) => {
      const { provider, http, apify } = setup();
      http.get.mockReturnValue(
        throwError(() => ({
          response: { status },
          config: { headers: { 'X-API-Key': 'fixture-key' } },
        })),
      );
      const failure = provider.fetchCreatives({
        organizationId: 'enabled-org',
        query: 'coffee',
        limit: 3,
      });
      await expect(failure).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(failure).rejects.not.toThrow('fixture-key');
      expect(http.get.mock.calls).toHaveLength(1);
      expect(apify.fetchMetaAdLibraryCreatives.mock.calls).toHaveLength(0);
    },
  );

  it('logs why a request failed without the request headers', async () => {
    const { service, http, logger } = setup();
    http.get.mockReturnValue(
      throwError(() => ({
        code: 'ERR_BAD_REQUEST',
        config: { headers: { 'X-API-Key': 'fixture-key' } },
        message: 'Request failed with status code 402',
        response: { status: 402 },
      })),
    );

    await expect(
      service.fetchCreatives({
        limit: 3,
        organizationId: 'enabled-org',
        query: 'coffee',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(logger.warn).toHaveBeenCalledWith(
      'Vexqo Meta ad collection failed',
      expect.objectContaining({
        cause: 'request_failed',
        code: 'ERR_BAD_REQUEST',
        organizationId: 'enabled-org',
        status: 402,
      }),
    );
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('fixture-key');
  });

  it('logs a source refusal as its own cause', async () => {
    const { service, http, logger } = setup();
    const refused = response(['1']);
    refused.data.search_information.refused_requests = 2;
    http.get.mockReturnValue(of(refused));

    await expect(
      service.fetchCreatives({
        limit: 3,
        organizationId: 'enabled-org',
        query: 'coffee',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(logger.warn).toHaveBeenCalledWith(
      'Vexqo Meta ad collection failed',
      expect.objectContaining({
        cause: 'refused_requests',
        refusedRequests: 2,
      }),
    );
  });

  it('does not interpret credential lookup failures as opt-out', async () => {
    const { provider, byok, apify } = setup();
    byok.lookupApiKey.mockRejectedValue(new Error('settings unavailable'));
    expect(await provider.getReadiness('enabled-org')).toMatchObject({
      available: false,
      status: 'unavailable',
      blockers: ['paid_creative_source_unavailable'],
    });
    await expect(
      provider.fetchCreatives({
        organizationId: 'enabled-org',
        query: 'coffee',
        limit: 3,
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(apify.fetchMetaAdLibraryCreatives.mock.calls).toHaveLength(0);
  });

  it.each([{ ads: [] }, { ...response(['1']).data, ads: [{ invalid: true }] }])(
    'rejects malformed or refused collections instead of saving empty snapshots',
    async (data) => {
      const { service, http } = setup();
      http.get.mockReturnValue(of({ data }));
      await expect(
        service.fetchCreatives({
          organizationId: 'enabled-org',
          query: 'coffee',
          limit: 3,
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    },
  );

  it.each([[], ['1']])(
    'rejects source refusals even when ads were returned: %j',
    async (...ids: string[]) => {
      const { provider, http, apify } = setup();
      const partial = response(ids);
      // A refusal is an upstream error in place of data, so this sample may be
      // incomplete even with valid ads. Do not persist it as a complete poll.
      partial.data.search_information.refused_requests = 1;
      http.get.mockReturnValue(of(partial));
      await expect(
        provider.fetchCreatives({
          organizationId: 'enabled-org',
          query: 'coffee',
          limit: 3,
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(apify.fetchMetaAdLibraryCreatives.mock.calls).toHaveLength(0);
    },
  );

  it.each([
    {
      query: 'brand-slug',
      externalAdvertiserId: undefined,
      field: 'q',
      value: 'brand-slug',
    },
    {
      query: 'Brand Name',
      externalAdvertiserId: 'brand-slug',
      field: 'q',
      value: 'Brand Name',
    },
    {
      query: '123',
      externalAdvertiserId: undefined,
      field: 'page_id',
      value: '123',
    },
    {
      query: 'Brand Name',
      externalAdvertiserId: '123',
      field: 'page_id',
      value: '123',
    },
  ])(
    'collects an advertiser using $field for $query',
    async ({ query, externalAdvertiserId, field, value }) => {
      const { service, http } = setup();
      const records = await service.fetchCreatives({
        organizationId: 'enabled-org',
        query,
        externalAdvertiserId,
        mode: 'advertiser',
        limit: 3,
      });
      expect(records?.map((row) => row.externalAdId)).toEqual(['1']);
      const params = new URL(http.get.mock.calls[0][0]).searchParams;
      expect(params.get(field)).toBe(value);
      expect(params.has(field === 'q' ? 'page_id' : 'q')).toBe(false);
    },
  );

  it('validates limits and keyword length before spending credits', async () => {
    const { service, http } = setup();
    await expect(
      service.fetchCreatives({
        organizationId: 'enabled-org',
        query: 'x'.repeat(101),
        mode: 'advertiser',
        limit: 3,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.fetchCreatives({
        organizationId: 'enabled-org',
        query: 'coffee',
        limit: Number.NaN,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(http.get.mock.calls).toHaveLength(0);
  });

  it('keeps visual searches free of text-only records and caps continuation requests', async () => {
    const { service, http } = setup();
    const textOnly = response(['1'], 'cursor-one');
    textOnly.data.ads[0].creatives[0].videos = [];
    http.get
      .mockReturnValueOnce(of(textOnly))
      .mockReturnValueOnce(of(response(['2'], 'cursor-two')));
    const rows = await service.fetchCreatives({
      organizationId: 'enabled-org',
      query: 'coffee',
      limit: 500,
      mediaType: 'visual',
    });
    expect(rows?.map((row) => row.externalAdId)).toEqual(['2']);
    expect(http.get.mock.calls).toHaveLength(2);
    expect(new URL(http.get.mock.calls[0][0]).searchParams.get('limit')).toBe(
      '50',
    );
  });

  it('rejects repeated pagination cursors instead of repeating paid requests', async () => {
    const { service, http } = setup();
    http.get.mockReturnValue(of(response(['1'], 'same-cursor')));
    await expect(
      service.fetchCreatives({
        organizationId: 'enabled-org',
        query: 'coffee',
        limit: 5,
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(http.get.mock.calls).toHaveLength(2);
  });
});
