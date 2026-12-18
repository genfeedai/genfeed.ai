import { GoogleAdsAdapter } from '@api/services/ads-gateway/adapters/google-ads.adapter';
import { LinkedInAdsAdapter } from '@api/services/ads-gateway/adapters/linkedin-ads.adapter';
import { MetaAdsAdapter } from '@api/services/ads-gateway/adapters/meta-ads.adapter';
import { TikTokAdsAdapter } from '@api/services/ads-gateway/adapters/tiktok-ads.adapter';
import { XAdsAdapter } from '@api/services/ads-gateway/adapters/x-ads.adapter';
import {
  type AdsAdapterContext,
  type AdsInsightsParams,
  AdsPlatform,
  type CrossPlatformComparison,
  type IAdsAdapter,
  type UnifiedInsights,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class AdsGatewayService {
  private readonly adapters: Map<AdsPlatform, IAdsAdapter>;

  constructor(
    metaAdapter: MetaAdsAdapter,
    googleAdapter: GoogleAdsAdapter,
    tiktokAdapter: TikTokAdsAdapter,
    xAdsAdapter: XAdsAdapter,
    linkedInAdsAdapter: LinkedInAdsAdapter,
    private readonly logger: LoggerService,
  ) {
    this.adapters = new Map<AdsPlatform, IAdsAdapter>([
      [AdsPlatform.META, metaAdapter],
      [AdsPlatform.GOOGLE, googleAdapter],
      [AdsPlatform.TIKTOK, tiktokAdapter],
      [AdsPlatform.X, xAdsAdapter],
      [AdsPlatform.LINKEDIN, linkedInAdsAdapter],
    ]);
  }

  getAdapter(platform: AdsPlatform): IAdsAdapter {
    const adapter = this.adapters.get(platform);
    if (!adapter) {
      throw new BadRequestException(`Unsupported platform: ${platform}`);
    }
    return adapter;
  }

  async comparePlatforms(
    contexts: Array<{ platform: AdsPlatform; ctx: AdsAdapterContext }>,
    params?: AdsInsightsParams,
  ): Promise<CrossPlatformComparison> {
    const results = await Promise.allSettled(
      contexts.map(async ({ platform, ctx }) => {
        const adapter = this.getAdapter(platform);
        const campaigns = await adapter.listCampaigns(ctx);

        let totalSpend = 0;
        let totalImpressions = 0;
        let totalClicks = 0;
        let totalConversions = 0;
        let totalRoas = 0;
        let roasCount = 0;

        const insightsRows = await this.campaignResults(
          adapter,
          ctx,
          campaigns,
          params,
        );
        for (const insights of insightsRows) {
          totalSpend += insights.spend;
          totalImpressions += insights.impressions;
          totalClicks += insights.clicks;
          totalConversions += insights.conversions || 0;
          if (insights.roas !== undefined) {
            totalRoas += insights.roas;
            roasCount++;
          }
        }

        return {
          avgCpc: totalClicks > 0 ? totalSpend / totalClicks : 0,
          avgCpm:
            totalImpressions > 0 ? (totalSpend / totalImpressions) * 1000 : 0,
          avgCtr:
            totalImpressions > 0 ? (totalClicks / totalImpressions) * 100 : 0,
          avgRoas: roasCount > 0 ? totalRoas / roasCount : undefined,
          campaignCount: campaigns.length,
          platform,
          totalClicks,
          totalConversions: totalConversions || undefined,
          totalImpressions,
          totalSpend,
        };
      }),
    );

    const platforms: Array<{
      platform: AdsPlatform;
      totalSpend: number;
      totalImpressions: number;
      totalClicks: number;
      avgCtr: number;
      avgCpc: number;
      avgCpm: number;
      totalConversions?: number;
      avgRoas?: number;
      campaignCount: number;
    }> = [];

    for (const result of results) {
      if (result.status === 'fulfilled') {
        platforms.push(result.value);
      }
    }

    for (const result of results) {
      if (result.status === 'rejected') {
        this.logger.error(
          'AdsGatewayService.comparePlatforms: platform comparison failed',
          result.reason,
        );
      }
    }

    const bestPerformer = this.determineBestPerformer(platforms);

    return { bestPerformer, platforms };
  }

  private async campaignResults(
    adapter: IAdsAdapter,
    ctx: AdsAdapterContext,
    campaigns: { id: string }[],
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights[]> {
    if (!campaigns.length) return [];
    if (adapter.listEntityResults) {
      const ids = new Set(campaigns.map((c) => c.id));
      const rows = await adapter.listEntityResults(ctx, {
        ...params,
        level: 'campaign',
      });
      return rows
        .filter((row) => ids.has(row.entityId))
        .map((row) => row.insights);
    }
    const results = await Promise.allSettled(
      campaigns.map((c) => adapter.getCampaignInsights(ctx, c.id, params)),
    );
    return results.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : [],
    );
  }

  private determineBestPerformer(
    platforms: Array<{
      platform: AdsPlatform;
      totalSpend: number;
      avgCtr: number;
      avgCpc: number;
      avgRoas?: number;
    }>,
  ): CrossPlatformComparison['bestPerformer'] {
    if (platforms.length === 0) {
      return {
        metric: 'none',
        platform: AdsPlatform.META,
        reason: 'No platform data available',
      };
    }

    // Prioritize ROAS if available, otherwise CTR
    const withRoas = platforms.filter(
      (p) => p.avgRoas !== undefined && p.avgRoas > 0,
    );

    if (withRoas.length > 0) {
      const best = withRoas.reduce((a, b) =>
        (a.avgRoas || 0) > (b.avgRoas || 0) ? a : b,
      );
      return {
        metric: 'roas',
        platform: best.platform,
        reason: `Best ROAS at ${(best.avgRoas || 0).toFixed(2)}x`,
      };
    }

    const best = platforms.reduce((a, b) => (a.avgCtr > b.avgCtr ? a : b));
    return {
      metric: 'ctr',
      platform: best.platform,
      reason: `Best CTR at ${best.avgCtr.toFixed(2)}%`,
    };
  }
}
