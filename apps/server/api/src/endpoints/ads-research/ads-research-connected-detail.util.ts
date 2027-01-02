import {
  mapConnectedResearchItem,
  ranksCampaigns,
} from '@api/endpoints/ads-research/ads-research-presentation.util';
import {
  type AdsAdapterContext,
  type AdsChannel,
  AdsPlatform,
  type IAdsAdapter,
  type UnifiedAd,
} from '@genfeedai/contracts/interfaces';
import type {
  AdsResearchDetail,
  AdsResearchPlatform,
} from '@genfeedai/contracts/interfaces/integrations/ads-research.interface';
import { traced } from '@libs/tracing/traced';

/** How Google and TikTok spell a running ad. */
const RUNNING_AD_STATUSES = new Set(['ENABLED', 'ENABLE']);

/**
 * Reads one listed ad or campaign from its ad account. The caller builds
 * `context`, which is where the credential, organization and brand are checked.
 */
export const readConnectedAdDetail = traced(
  'readConnectedAdDetail',
  async (
    adapter: IAdsAdapter,
    context: AdsAdapterContext,
    params: {
      platform: AdsResearchPlatform;
      credentialId: string;
      adAccountId: string;
      adId: string;
      channel?: AdsChannel;
      loginCustomerId?: string;
    },
  ): Promise<AdsResearchDetail | null> => {
    const [ads, topPerformers] = await Promise.all([
      adapter.listAds(context),
      adapter.getTopPerformers(context, {
        limit: 25,
        metric: 'performanceScore',
      }),
    ]);

    const ad = ads.find((item) => item.id === params.adId);
    const campaign =
      !ad && ranksCampaigns(params.platform)
        ? await findConnectedCampaign(adapter, context, params.adId, ads)
        : undefined;
    const entity = ad ?? campaign;
    if (!entity) {
      return null;
    }

    const creative = entity.creative;
    const topMatch = topPerformers.find((item) => item.id === params.adId);
    const topInsights =
      topMatch?.insights ??
      (campaign
        ? await adapter.getCampaignInsights(context, campaign.id)
        : undefined);
    const base = mapConnectedResearchItem({
      ad,
      adAccountId: params.adAccountId,
      channel: params.channel,
      creative,
      credentialId: params.credentialId,
      insightMetric: topMatch?.metric,
      loginCustomerId: params.loginCustomerId,
      metricValue: topMatch?.value,
      name: topMatch?.name || entity.name,
      platform: params.platform as AdsResearchPlatform,
      sourceId: params.adId,
      status: entity.status,
      topInsights,
    });

    return {
      ...base,
      ...(campaign
        ? { campaignId: campaign.id, campaignName: campaign.name }
        : {}),
      creative: {
        body: creative?.body,
        cta: creative?.callToAction,
        headline: creative?.title,
        imageUrls: creative?.imageUrl ? [creative.imageUrl] : [],
        landingPageUrl: creative?.linkUrl,
        videoUrls:
          params.platform === AdsPlatform.GOOGLE && creative?.videoId
            ? [`https://www.youtube.com/watch?v=${creative.videoId}`]
            : [],
      },
    };
  },
);

/**
 * A campaign of this ad account, with the creative of one of its own ads: a
 * running one when there is one. `context` already passed the credential check.
 */
async function findConnectedCampaign(
  adapter: IAdsAdapter,
  context: AdsAdapterContext,
  campaignId: string,
  accountAds: UnifiedAd[],
) {
  const campaigns = await adapter.listCampaigns(context);
  const campaign = campaigns.find((item) => item.id === campaignId);
  if (!campaign) {
    return undefined;
  }

  const adSets = await adapter.listAdSets(context, campaign.id);
  const adSetIds = new Set(adSets.map((adSet) => adSet.id));
  const ads = accountAds.filter((item) => adSetIds.has(item.adSetId));
  const source =
    ads.find((item) => RUNNING_AD_STATUSES.has(item.status)) ?? ads[0];

  return {
    creative: source?.creative,
    id: campaign.id,
    name: campaign.name,
    status: campaign.status,
  };
}
