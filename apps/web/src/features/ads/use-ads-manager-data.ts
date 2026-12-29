import {
  AdsPlatform,
  type ICredential,
  type UnifiedAd,
  type UnifiedEntityResults,
} from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { AdsGatewayService } from '@services/ads/ads-gateway.service';
import type { AdsAccountScope } from '@services/ads/ads-gateway.types';
import { useMemo } from 'react';
import {
  rankAdResults,
  toCreativeRow,
  toEntityRows,
} from '@/features/ads/ads-manager.helpers';
import { loadAdsRecommendations } from '@/features/ads/ads-recommendations.helpers';
import type {
  AdsEntityRow,
  UseAdsCreativesOptions,
  UseAdsManagerDataOptions,
} from '@/features/ads/props/ads-manager.props';

/** Ad platforms are slow and rate limited; Refresh always asks again. */
export const ADS_STALE_TIME_MS = 60_000;
const NO_ROWS: AdsEntityRow[] = [];
const NO_RESULTS: UnifiedEntityResults[] = [];

const service = (token: string) => AdsGatewayService.getInstance(token);

function getAccountKey(account: AdsAccountScope): string[] {
  return [
    'ads-manager',
    account.platform,
    account.credentialId,
    account.adAccountId,
    account.loginCustomerId ?? '',
  ];
}

/** Ad accounts one connected ad login can reach. */
export function useAdAccounts(
  login: ICredential | undefined,
  platform: AdsPlatform | undefined,
) {
  const credentialId = login?.id ?? '';
  const targetPlatform = platform ?? AdsPlatform.META;
  return useAuthedQuery({
    enabled:
      Boolean(login) &&
      Boolean(platform) &&
      login?.adsCapability !== 'reconnect',
    queryFn: (ads: AdsGatewayService, signal) =>
      ads.listAccounts(targetPlatform, credentialId, signal),
    queryKey: ['ads-manager', targetPlatform, credentialId, 'accounts'],
    service,
    staleTime: ADS_STALE_TIME_MS,
  });
}

/**
 * The list on the current level with its results. Parent lists stay loaded so
 * the breadcrumb can name them. Results load apart from the list: a slow or
 * failed report never hides the ads themselves.
 */
export function useAdsManagerData({
  adSetId = '',
  campaignId = '',
  datePreset,
  level,
  scope,
}: UseAdsManagerDataOptions) {
  const account = scope ?? {
    adAccountId: '',
    credentialId: '',
    platform: AdsPlatform.META,
  };
  const hasAccount = Boolean(scope);
  const accountKey = getAccountKey(account);
  const campaigns = useAuthedQuery({
    enabled: hasAccount,
    queryFn: (ads: AdsGatewayService, signal) =>
      ads.listCampaigns(account, signal),
    queryKey: [...accountKey, 'campaigns'],
    service,
    staleTime: ADS_STALE_TIME_MS,
  });
  const adSets = useAuthedQuery({
    enabled: hasAccount && level !== 'campaign',
    queryFn: (ads: AdsGatewayService, signal) =>
      ads.listAdSets(account, campaignId, signal),
    queryKey: [...accountKey, 'adsets', campaignId],
    service,
    staleTime: ADS_STALE_TIME_MS,
  });
  const ads = useAuthedQuery({
    enabled: hasAccount && level === 'ad',
    queryFn: (gateway: AdsGatewayService, signal) =>
      gateway.listAds(account, adSetId, signal),
    queryKey: [...accountKey, 'ads', adSetId],
    service,
    staleTime: ADS_STALE_TIME_MS,
  });
  const parentId = { ad: adSetId, adset: campaignId, campaign: undefined }[
    level
  ];
  const results = useAuthedQuery({
    enabled: hasAccount,
    queryFn: (gateway: AdsGatewayService, signal) =>
      gateway.listResults(account, { datePreset, level, parentId }, signal),
    queryKey: [...accountKey, 'results', level, parentId ?? '', datePreset],
    service,
    staleTime: ADS_STALE_TIME_MS,
  });

  const list = { ad: ads, adset: adSets, campaign: campaigns }[level];
  const entities: AdsEntityRow[] = list.data ?? NO_ROWS;
  const rows = useMemo(
    () => toEntityRows(entities, results.data ?? NO_RESULTS),
    [entities, results.data],
  );

  return {
    adSetName: adSets.data?.find((item) => item.id === adSetId)?.name,
    campaignName: campaigns.data?.find((item) => item.id === campaignId)?.name,
    list,
    results,
    rows,
  };
}

const PREVIEWS_PER_PAGE = 24;
const NO_ADS: UnifiedAd[] = [];

/**
 * Every ad of one account that ran in the dates, best first. Only the ads on
 * the current page are asked for their picture and name.
 */
export function useAdsCreatives({
  datePreset,
  page,
  scope,
  sort,
}: UseAdsCreativesOptions) {
  const account = scope ?? {
    adAccountId: '',
    credentialId: '',
    platform: AdsPlatform.META,
  };
  const accountKey = getAccountKey(account);
  const results = useAuthedQuery({
    enabled: Boolean(scope),
    queryFn: (gateway: AdsGatewayService, signal) =>
      gateway.listResults(account, { datePreset, level: 'ad' }, signal),
    queryKey: [...accountKey, 'results', 'ad', '', datePreset],
    service,
    staleTime: ADS_STALE_TIME_MS,
  });
  const ranked = useMemo(
    () => rankAdResults(results.data ?? NO_RESULTS, sort),
    [results.data, sort],
  );
  const totalPages = Math.max(1, Math.ceil(ranked.length / PREVIEWS_PER_PAGE));
  const start = (Math.min(page, totalPages) - 1) * PREVIEWS_PER_PAGE;
  const visible = ranked.slice(start, start + PREVIEWS_PER_PAGE);
  const adIds = visible.map((result) => result.entityId);
  const previews = useAuthedQuery({
    enabled: Boolean(scope) && adIds.length > 0,
    queryFn: (gateway: AdsGatewayService, signal) =>
      gateway.listAdsByIds(account, adIds, signal),
    // The order on screen doesn't change what is read.
    queryKey: [...accountKey, 'ads-by-id', adIds.toSorted().join(',')],
    service,
    staleTime: ADS_STALE_TIME_MS,
  });
  const ads = new Map((previews.data ?? NO_ADS).map((ad) => [ad.id, ad]));

  return {
    previews,
    results,
    rows: visible.map((result) =>
      toCreativeRow(result, ads.get(result.entityId)),
    ),
    totals: { totalDocs: ranked.length, totalPages },
  };
}

/** What to change in one Meta account, by its last seven days. */
export function useAdsRecommendations(scope: AdsAccountScope | undefined) {
  const account = scope ?? {
    adAccountId: '',
    credentialId: '',
    platform: AdsPlatform.META,
  };
  return useAuthedQuery({
    enabled: Boolean(scope),
    queryFn: (gateway: AdsGatewayService, signal) =>
      loadAdsRecommendations(gateway, account, signal),
    queryKey: [...getAccountKey(account), 'recommendations'],
    service,
    staleTime: ADS_STALE_TIME_MS,
  });
}
