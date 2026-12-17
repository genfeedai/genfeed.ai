import {
  AdsPlatform,
  type ICredential,
  type UnifiedEntityResults,
} from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { AdsGatewayService } from '@services/ads/ads-gateway.service';
import { useMemo } from 'react';
import { toEntityRows } from '@/features/ads/ads-manager.helpers';
import type {
  AdsEntityRow,
  UseAdsManagerDataOptions,
} from '@/features/ads/props/ads-manager.props';

/** Ad platforms are slow and rate limited; Refresh always asks again. */
const ADS_STALE_TIME_MS = 60_000;
const NO_ROWS: AdsEntityRow[] = [];
const NO_RESULTS: UnifiedEntityResults[] = [];

const service = (token: string) => AdsGatewayService.getInstance(token);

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
  const accountKey = [
    'ads-manager',
    account.platform,
    account.credentialId,
    account.adAccountId,
    account.loginCustomerId ?? '',
  ];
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
