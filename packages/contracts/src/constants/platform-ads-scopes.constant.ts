import { CredentialPlatform } from '..';

/**
 * Scopes a platform must have granted before Genfeed can read the ad accounts
 * behind a connected account.
 *
 * Kept apart from `PLATFORM_REQUIRED_PUBLISH_SCOPES`: a missing ads scope
 * never blocks publishing. Platforms whose connection only exists for ads
 * (Google Ads, TikTok Ads) have no entry: connecting them is the grant.
 */
export const PLATFORM_REQUIRED_ADS_SCOPES = {
  [CredentialPlatform.FACEBOOK]: ['ads_read'],
} as const satisfies Partial<Record<CredentialPlatform, readonly string[]>>;

/** Scopes a platform must have granted before Genfeed can change those ads. */
export const PLATFORM_REQUIRED_ADS_EDIT_SCOPES = {
  [CredentialPlatform.FACEBOOK]: ['ads_management'],
} as const satisfies Record<AdsPlatformWithRequiredScopes, readonly string[]>;

export type AdsPlatformWithRequiredScopes =
  keyof typeof PLATFORM_REQUIRED_ADS_SCOPES;

export function getRequiredAdsScopes(
  platform: string,
): readonly string[] | undefined {
  if (!(platform in PLATFORM_REQUIRED_ADS_SCOPES)) {
    return undefined;
  }

  return PLATFORM_REQUIRED_ADS_SCOPES[
    platform as AdsPlatformWithRequiredScopes
  ];
}

export function getRequiredAdsEditScopes(
  platform: string,
): readonly string[] | undefined {
  if (!(platform in PLATFORM_REQUIRED_ADS_EDIT_SCOPES)) {
    return undefined;
  }

  return PLATFORM_REQUIRED_ADS_EDIT_SCOPES[
    platform as AdsPlatformWithRequiredScopes
  ];
}
