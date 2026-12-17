import type { AdsPlatform } from '@genfeedai/contracts/interfaces';
import type {
  AdsDiscoverParams,
  AdsGatewayInsightsParams,
  AdsLiveSearchParams,
} from '@mcp/services/client/client.types';
import type { ClientService } from '@mcp/services/client.service';
import { toolDataText } from '@mcp/ui/card-text';

/**
 * Platform-generic ads gateway tools and public ads research discovery / live
 * keyword search tools.
 *
 * Unlike the Meta and Google tool files, these serve every supported platform
 * via the `platform` argument instead of one tool per platform.
 */
function toGatewayParams(
  args: Record<string, unknown>,
  entityKey: 'adId' | 'adSetId',
): AdsGatewayInsightsParams {
  return {
    adAccountId: args.adAccountId as string,
    credentialId: args.credentialId as string,
    datePreset: args.datePreset as string | undefined,
    entityId: args[entityKey] as string,
    loginCustomerId: args.loginCustomerId as string | undefined,
    platform: args.platform as AdsPlatform,
    since: args.since as string | undefined,
    until: args.until as string | undefined,
  };
}

function readCountries(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    const items = value.filter(
      (entry): entry is string =>
        typeof entry === 'string' && entry.trim().length > 0,
    );
    return items.length > 0 ? items : undefined;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const items = value
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    return items.length > 0 ? items : undefined;
  }
  return undefined;
}

function toResearchSearchParams(
  args: Record<string, unknown>,
): AdsDiscoverParams & AdsLiveSearchParams {
  return {
    brandId: typeof args.brandId === 'string' ? args.brandId : undefined,
    countries: readCountries(args.countries),
    keyword: args.keyword as string,
    limit: typeof args.limit === 'number' ? args.limit : undefined,
    mediaType: args.mediaType as 'visual' | 'image' | 'video' | undefined,
    platform: typeof args.platform === 'string' ? args.platform : undefined,
  };
}

const META_ID = /^[0-9]+$/;
async function editMeta(
  client: ClientService,
  name: string,
  args: Record<string, unknown>,
  collection: 'campaigns' | 'adsets' | 'ads',
  key: string,
) {
  const { [key]: id, ...changes } = args;
  if (typeof id !== 'string' || !META_ID.test(id))
    throw new Error('Invalid Meta object ID.');
  if (changes.status !== undefined && changes.status !== 'PAUSED')
    throw new Error('Only PAUSED is supported.');
  const data = await client.ads.updateMetaEntity(collection, id, changes);
  const text = toolDataText(data, name);
  return {
    structuredContent: { data },
    content: [
      {
        type: 'text' as const,
        text:
          data.record === null
            ? `Saved. The refreshed values could not be loaded. Do not send this change again. ${text}`
            : text,
      },
    ],
  };
}

export function handleAdsGatewayTool(
  client: ClientService,
  name: string,
  args: Record<string, unknown>,
) {
  const handlers: Record<
    string,
    (args: Record<string, unknown>) => Promise<{
      content: Array<{ text: string; type: 'text' }>;
      structuredContent?: Record<string, unknown>;
    }>
  > = {
    create_ads_meta_draft: async (input) => {
      const data = await client.ads.createMetaDraft(input);
      return {
        structuredContent: { data },
        content: [{ type: 'text' as const, text: toolDataText(data, name) }],
      };
    },
    update_ads_ad: (a) => editMeta(client, name, a, 'ads', 'adId'),
    update_ads_adset: (a) => editMeta(client, name, a, 'adsets', 'adSetId'),
    update_ads_campaign: (a) =>
      editMeta(client, name, a, 'campaigns', 'campaignId'),
    get_ads_ad_insights: async (a) => {
      const result = await client.getAdsAdInsights(toGatewayParams(a, 'adId'));
      return {
        structuredContent: { data: result },
        content: [
          {
            text: `Ad Insights (${a.platform}):\n\n${toolDataText(result, name)}`,
            type: 'text' as const,
          },
        ],
      };
    },
    get_ads_adset_insights: async (a) => {
      const result = await client.getAdsAdSetInsights(
        toGatewayParams(a, 'adSetId'),
      );
      return {
        structuredContent: { data: result },
        content: [
          {
            text: `Ad Set Insights (${a.platform}):\n\n${toolDataText(result, name)}`,
            type: 'text' as const,
          },
        ],
      };
    },
    get_ads_discover: async (a) => {
      const params = toResearchSearchParams(a);
      const result = await client.ads.discoverAds(params);
      return {
        structuredContent: { data: result },
        content: [
          {
            text: `Saved Ads Discovery (${params.platform ?? 'meta'}, "${params.keyword}"):\n\n${toolDataText(result, name)}`,
            type: 'text' as const,
          },
        ],
      };
    },
    get_ads_search: async (a) => {
      const params = toResearchSearchParams(a);
      const result = await client.ads.searchAds(params);
      return {
        structuredContent: { data: result },
        content: [
          {
            text: `Live Ad Library Search (${params.platform ?? 'meta'}, "${params.keyword}"):\n\n${toolDataText(result, name)}`,
            type: 'text' as const,
          },
        ],
      };
    },
  };

  const handler = handlers[name];
  if (!handler) throw new Error(`Unknown ads gateway tool: ${name}`);
  return handler(args);
}
