import { useBrand } from '@contexts/user/brand-context/brand-context';
import type { AdsPlatform, ICredential } from '@genfeedai/contracts/interfaces';
import type { AdsAccountScope } from '@services/ads/ads-gateway.types';
import {
  getAdsConnections,
  getCredentialAdsPlatform,
  pickAdAccount,
  pickAdsLogin,
} from '@/features/ads/ads-manager.helpers';
import type {
  AdsAccountSelection,
  AdsLogins,
  AdsManagerLocation,
} from '@/features/ads/props/ads-manager.props';
import { useAdAccounts } from '@/features/ads/use-ads-manager-data';

const NO_LOGINS: ICredential[] = [];

/** The brand's connected ad logins, of every ad platform. */
export function useAdsLogins(): AdsLogins {
  const {
    credentialsError,
    credentialsLoading,
    isBrandScopeResolved,
    isReady,
    refreshBrands,
    selectedBrand,
  } = useBrand();
  const areLoginsReady = isReady && isBrandScopeResolved && !credentialsLoading;
  // The brand context's own `credentials` leaves out ads-only logins.
  const connections = areLoginsReady
    ? getAdsConnections(selectedBrand?.credentials ?? [])
    : NO_LOGINS;
  return {
    areLoginsReady,
    connections,
    hasCredentialsError: Boolean(credentialsError),
    logins: connections.filter(({ isConnected }) => isConnected),
    refreshBrands,
  };
}

/**
 * The chosen login and ad account, of one platform when `only` names it.
 * `pickAccount` decides what stands in for an account nobody chose.
 */
export function useAdsAccount(
  location: AdsManagerLocation,
  only?: AdsPlatform,
  pickAccount = pickAdAccount,
): AdsAccountSelection {
  const adsLogins = useAdsLogins();
  const logins = only
    ? adsLogins.logins.filter((item) => getCredentialAdsPlatform(item) === only)
    : adsLogins.logins;
  const login = pickAdsLogin(logins, location.credential);
  const platform = login ? getCredentialAdsPlatform(login) : undefined;
  const accounts = useAdAccounts(login, platform);
  const account = pickAccount(accounts.data ?? [], location.account);
  const scope: AdsAccountScope | undefined =
    login && platform && account
      ? {
          adAccountId: account.id,
          credentialId: login.id,
          ...(account.loginCustomerId
            ? { loginCustomerId: account.loginCustomerId }
            : {}),
          platform,
        }
      : undefined;

  return {
    ...adsLogins,
    logins,
    account,
    accounts,
    login,
    only,
    platform,
    scope,
  };
}
