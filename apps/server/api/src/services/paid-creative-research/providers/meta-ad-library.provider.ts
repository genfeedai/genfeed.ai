import type { PaidCreativeFetchParams } from '@api/services/integrations/apify/services/modules/apify-ads.service';
import { ApifyAdsService } from '@api/services/integrations/apify/services/modules/apify-ads.service';
import { VexqoAdsService } from '@api/services/integrations/vexqo/vexqo-ads.service';
import type { PaidCreativeReadiness } from '@api/services/paid-creative-research/interfaces/paid-creative-research.interface';
import { ApifyArchiveProvider } from '@api/services/paid-creative-research/providers/apify-archive.provider';
import type {
  NormalizedPaidCreativeRecord,
  PaidCreativeProvider,
} from '@genfeedai/integrations/ads';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * Meta's Ad Library publishes every active ad on Facebook and Instagram, not
 * just political ones — but the official `ads_archive` Graph endpoint only
 * serves the political/issue subset (plus the EU DSA feed). Commercial
 * competitor research therefore reads the public library surface through an
 * organization-owned Vexqo key when configured, otherwise an Apify actor.
 */
@Traced()
@Injectable()
export class MetaAdLibraryProvider extends ApifyArchiveProvider {
  readonly documentationUrl = 'https://www.facebook.com/ads/library/';
  readonly provider: PaidCreativeProvider = 'meta_ads_library';

  constructor(
    apifyAdsService: ApifyAdsService,
    configService: ConfigService,
    private readonly vexqo: VexqoAdsService,
  ) {
    super(apifyAdsService, configService);
  }

  async getReadiness(organizationId?: string): Promise<PaidCreativeReadiness> {
    if (await this.vexqo.isConfigured(organizationId)) {
      return {
        available: true,
        blockers: [],
        documentationUrl: this.documentationUrl,
        status: 'available',
      };
    }
    return super.getReadiness();
  }

  protected async runArchive(
    params: PaidCreativeFetchParams,
  ): Promise<NormalizedPaidCreativeRecord[]> {
    const records = await this.vexqo.fetchCreatives(params);
    return records ?? this.apifyAdsService.fetchMetaAdLibraryCreatives(params);
  }
}
