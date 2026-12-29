import { CredentialPlatform } from '@genfeedai/contracts';

/**
 * True for a Facebook login that shared no Page. Its row names the person who
 * signed in but has no `externalId`, because that column holds the Page posts,
 * comments and messages belong to. Such a login can only be used for Meta Ads.
 */
export function isAdsOnlyConnection(connection: {
  externalId?: string | null;
  externalName?: string | null;
  platform?: string | null;
}): boolean {
  return (
    connection.platform?.toLowerCase() === CredentialPlatform.FACEBOOK &&
    !connection.externalId &&
    Boolean(connection.externalName)
  );
}
