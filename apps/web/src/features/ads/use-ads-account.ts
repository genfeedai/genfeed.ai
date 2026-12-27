import { useBrand } from '@contexts/user/brand-context/brand-context';
import type { AdsAccountScope } from '@services/ads/ads-gateway.types';
import {
  getAdsLogins,
  getCredentialAdsPlatform,
  pickAdAccount,
  pickAdsLogin,
} from '@/features/ads/ads-manager.helpers';
import type {
  AdsAccountSelection,
  AdsManagerLocation,
} from '@/features/ads/props/ads-manager.props';
import { useAdAccounts } from '@/features/ads/use-ads-manager-data';

export function useAdsAccount(
  location: AdsManagerLocation,
): AdsAccountSelection {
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
  const logins = getAdsLogins(selectedBrand?.credentials ?? []);
  const login = areLoginsReady
    ? pickAdsLogin(logins, location.credential)
    : undefined;
  const platform = login ? getCredentialAdsPlatform(login) : undefined;
  const accounts = useAdAccounts(login, platform);
  const account = pickAdAccount(accounts.data ?? [], location.account);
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
    account,
    accounts,
    areLoginsReady,
    hasCredentialsError: Boolean(credentialsError),
    login,
    logins,
    platform,
    refreshBrands,
    scope,
  };
}
