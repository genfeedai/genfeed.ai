import type { ApifyAdsService } from '@api/services/integrations/apify/services/modules/apify-ads.service';
import type { VexqoAdsService } from '@api/services/integrations/vexqo/vexqo-ads.service';
import { GoogleAdsTransparencyProvider } from '@api/services/paid-creative-research/providers/google-ads-transparency.provider';
import { MetaAdLibraryProvider } from '@api/services/paid-creative-research/providers/meta-ad-library.provider';
import { PaidCreativeProviderRegistry } from '@api/services/paid-creative-research/providers/paid-creative-provider.registry';
import { TikTokCreativeCenterProvider } from '@api/services/paid-creative-research/providers/tiktok-creative-center.provider';
import { XAdsRepositoryProvider } from '@api/services/paid-creative-research/providers/x-ads-repository.provider';
import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';

function buildConfig(values: Record<string, string> = {}): ConfigService {
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

function buildLogger(): LoggerService {
  return {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  } as unknown as LoggerService;
}

function buildApifyAdsService(): ApifyAdsService {
  return {
    fetchGoogleAdsTransparencyCreatives: vi.fn().mockResolvedValue([]),
    fetchMetaAdLibraryCreatives: vi.fn().mockResolvedValue([]),
    fetchTikTokAdsLibraryCreatives: vi.fn().mockResolvedValue([]),
  } as unknown as ApifyAdsService;
}

function buildRegistry(
  config: ConfigService,
  isVexqoConfigured = async () => false,
): {
  apifyAdsService: ApifyAdsService;
  registry: PaidCreativeProviderRegistry;
} {
  const apifyAdsService = buildApifyAdsService();

  return {
    apifyAdsService,
    registry: new PaidCreativeProviderRegistry(
      new GoogleAdsTransparencyProvider(apifyAdsService, config),
      new MetaAdLibraryProvider(apifyAdsService, config, {
        isConfigured: isVexqoConfigured,
        fetchCreatives: async () => undefined,
      } as unknown as VexqoAdsService),
      new TikTokCreativeCenterProvider(apifyAdsService, config),
      new XAdsRepositoryProvider(config, buildLogger()),
    ),
  };
}

describe('PaidCreativeProviderRegistry (#3537)', () => {
  it('routes every watched platform to the archive that actually publishes it', () => {
    const { registry } = buildRegistry(buildConfig());

    expect(registry.resolve('meta').provider).toBe('meta_ads_library');
    expect(registry.resolve('tiktok').provider).toBe('tiktok_ads_library');
    expect(registry.resolve('google').provider).toBe(
      'google_ads_transparency_center',
    );
    expect(registry.resolve('x').provider).toBe('x_ads_repository');
  });

  it('resolves youtube to the Google transparency archive rather than inventing a YouTube pool', () => {
    const { registry } = buildRegistry(buildConfig());

    expect(registry.resolve('youtube')).toBe(registry.resolve('google'));
    expect(registry.resolve('youtube').provider).toBe(
      'google_ads_transparency_center',
    );
  });

  it('reports every platform as unavailable with a machine code when Apify is unconfigured', async () => {
    const { registry } = buildRegistry(buildConfig());

    const readiness = await registry.getReadiness('org-1');

    expect(readiness.map((entry) => entry.platform).sort()).toEqual([
      'google',
      'meta',
      'tiktok',
      'x',
      'youtube',
    ]);
    expect(readiness.every((entry) => entry.available)).toBe(false);
    expect(readiness.every((entry) => entry.blockers.length > 0)).toBe(true);
    expect(
      readiness.find((entry) => entry.platform === AdsPlatform.META)?.blockers,
    ).toEqual(['paid_creative_apify_token_missing']);
  });

  it('opens only the Apify-backed archives once the token is present', async () => {
    const { registry } = buildRegistry(
      buildConfig({ APIFY_API_TOKEN: 'token-1' }),
    );

    const available = (await registry.getReadiness('org-1'))
      .filter((entry) => entry.available)
      .map((entry) => entry.platform)
      .sort();

    expect(available).toEqual(['google', 'meta', 'tiktok', 'youtube']);
  });

  it('keeps other platforms ready when Meta credential lookup fails', async () => {
    const { registry } = buildRegistry(
      buildConfig({ APIFY_API_TOKEN: 'token-1' }),
      async () => {
        throw new Error('credential lookup failed');
      },
    );
    const readiness = await registry.getReadiness('org-1');
    expect(readiness).toHaveLength(5);
    expect(
      readiness.find((entry) => entry.platform === AdsPlatform.META),
    ).toMatchObject({
      available: false,
      status: 'unavailable',
      blockers: ['paid_creative_source_unavailable'],
    });
    expect(
      readiness
        .filter((entry) => entry.available)
        .map((entry) => entry.platform)
        .sort(),
    ).toEqual(['google', 'tiktok', 'youtube']);
  });

  it('keeps X fail-closed even with every environment flag set', async () => {
    const { registry } = buildRegistry(
      buildConfig({
        APIFY_API_TOKEN: 'token-1',
        X_ADS_REPOSITORY_COMMERCIAL_USE_APPROVED: 'true',
        X_ADS_REPOSITORY_ENTITLEMENT_CONFIRMED: 'true',
      }),
    );

    const readiness = await registry.getReadiness('org-1');
    const blocked = readiness.filter((entry) => !entry.available);

    expect(blocked.map((entry) => entry.platform).sort()).toEqual(['x']);
    expect(
      readiness.find((entry) => entry.platform === AdsPlatform.X)?.blockers,
    ).toEqual(['x_ads_repository_contract_fixtures_missing']);
    expect(
      readiness.find((entry) => entry.platform === AdsPlatform.GOOGLE)
        ?.blockers,
    ).toEqual([]);
  });

  it('requires both X repository approval flags to be explicitly true', async () => {
    const { registry } = buildRegistry(
      buildConfig({
        X_ADS_REPOSITORY_COMMERCIAL_USE_APPROVED: 'false',
        X_ADS_REPOSITORY_ENTITLEMENT_CONFIRMED: 'false',
      }),
    );

    expect(
      (await registry.getReadiness('org-1')).find(
        (entry) => entry.platform === AdsPlatform.X,
      )?.blockers,
    ).toEqual([
      'x_ads_repository_entitlement_not_confirmed',
      'x_ads_repository_commercial_use_not_approved',
      'x_ads_repository_contract_fixtures_missing',
    ]);
  });

  it('refuses to fetch from a fail-closed archive instead of returning an empty archive', async () => {
    const { registry } = buildRegistry(
      buildConfig({ APIFY_API_TOKEN: 'token-1' }),
    );

    await expect(
      registry.resolve('x').fetchCreatives({ limit: 10, query: 'nike' }),
    ).rejects.toThrow(/unavailable/i);
  });

  it('passes the archive query straight through to the Apify actor', async () => {
    const { apifyAdsService, registry } = buildRegistry(
      buildConfig({ APIFY_API_TOKEN: 'token-1' }),
    );

    await registry.resolve('meta').fetchCreatives({
      countries: ['US'],
      limit: 25,
      query: 'nike',
    });

    expect(apifyAdsService.fetchMetaAdLibraryCreatives).toHaveBeenCalledWith({
      countries: ['US'],
      limit: 25,
      query: 'nike',
    });
  });
});
