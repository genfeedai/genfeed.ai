import { useBrand } from '@contexts/user/brand-context/brand-context';
import type { ICredential } from '@genfeedai/contracts/interfaces';
import type { AdsAccountScope } from '@services/ads/ads-gateway.types';
import {
  getAdsLogins,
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
  return {
    areLoginsReady,
    hasCredentialsError: Boolean(credentialsError),
    // The brand context's own `credentials` leaves out ads-only logins.
    logins: areLoginsReady
      ? getAdsLogins(selectedBrand?.credentials ?? [])
      : NO_LOGINS,
    refreshBrands,
  };
}

export function useAdsAccount(
  location: AdsManagerLocation,
): AdsAccountSelection {
  const adsLogins = useAdsLogins();
  const login = pickAdsLogin(adsLogins.logins, location.credential);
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

  return { ...adsLogins, account, accounts, login, platform, scope };
}
