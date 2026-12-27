import type { ICredential } from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { AdsGatewayService } from '@services/ads/ads-gateway.service';
import {
  type AdsOverviewRange,
  getOverviewPeriods,
  loadOverviewAccounts,
  loadOverviewAds,
  loadOverviewReports,
} from '@/features/ads/ads-overview.helpers';
import type { AdsOverviewAccount } from '@/features/ads/props/ads-overview.props';
import { ADS_STALE_TIME_MS } from '@/features/ads/use-ads-manager-data';

const service = (token: string) => AdsGatewayService.getInstance(token);

/** The ad accounts all of a brand's readable logins reach. */
export function useOverviewAccounts(logins: ICredential[]) {
  return useAuthedQuery({
    enabled: logins.length > 0,
    queryFn: (gateway: AdsGatewayService, signal) =>
      loadOverviewAccounts(gateway, logins, signal),
    queryKey: ['ads-overview', 'accounts', logins.map(({ id }) => id)],
    service,
    staleTime: ADS_STALE_TIME_MS,
  });
}

/** Results of the chosen accounts, and their strongest and weakest ads. */
export function useAdsOverview(
  accounts: AdsOverviewAccount[],
  range: AdsOverviewRange,
) {
  const periods = getOverviewPeriods(range, Date.now());
  const scopeKey = [
    accounts.map(({ key, scope }) => `${scope.credentialId}:${key}`),
    periods.current,
  ];
  const reports = useAuthedQuery({
    enabled: accounts.length > 0,
    queryFn: (gateway: AdsGatewayService, signal) =>
      loadOverviewReports(gateway, accounts, periods, signal),
    queryKey: ['ads-overview', 'reports', ...scopeKey],
    service,
    staleTime: ADS_STALE_TIME_MS,
  });
  const ads = useAuthedQuery({
    enabled: accounts.length > 0,
    queryFn: (gateway: AdsGatewayService, signal) =>
      loadOverviewAds(gateway, accounts, periods, signal),
    queryKey: ['ads-overview', 'ads', ...scopeKey],
    service,
    staleTime: ADS_STALE_TIME_MS,
  });
  return { ads, periods, reports };
}
