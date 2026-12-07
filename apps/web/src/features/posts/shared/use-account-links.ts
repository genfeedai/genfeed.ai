'use client';

import {
  APP_ROUTES,
  createBrandAppRoute,
} from '@genfeedai/contracts/constants';
import type { ICredential } from '@genfeedai/contracts/interfaces';
import { SocialUrlHelper } from '@genfeedai/helpers/social-url.helper';
import type { ConnectedAccountLinks } from '@genfeedai/props/ui/display/connected-account.props';
import { useOrgUrl } from '@hooks/navigation/use-org-url';

type AccountLinkSource = Pick<
  ICredential,
  'externalHandle' | 'externalId' | 'platform'
> & { brand?: Pick<NonNullable<ICredential['brand']>, 'slug'> };

/**
 * Where a post's account header leads: the account name opens the account's
 * brand page in the app, the `@handle` opens its profile on the social network.
 *
 * A link is left out when it has no real target: a credential that was never
 * resolved to a handle gets no profile link, and a brand with no slug in the
 * URL or on the credential gets no brand link.
 */
export function useAccountLinks(
  credential: AccountLinkSource | null | undefined,
): ConnectedAccountLinks {
  const { orgSlug, brandSlug } = useOrgUrl();

  if (!credential) {
    return {};
  }

  const brand = credential.brand?.slug || brandSlug;

  return {
    handleHref: credential.externalHandle?.trim()
      ? SocialUrlHelper.buildProfileUrl(
          credential.platform,
          credential.externalHandle,
          credential.externalId,
        )
      : undefined,
    nameHref:
      orgSlug && brand
        ? createBrandAppRoute(orgSlug, brand, APP_ROUTES.SETTINGS.PROFILE)
        : undefined,
  };
}
