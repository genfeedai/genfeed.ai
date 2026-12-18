import { parseGrantedOAuthScopes } from '@genfeedai/helpers';
import { HttpException, HttpStatus } from '@nestjs/common';

/** What the Advertising API product grants, and what this integration asks. */
export const LINKEDIN_ADS_SCOPES = ['r_ads', 'r_ads_reporting', 'rw_ads'];

export function createLinkedInAdsScopeException(
  missing: string[] = LINKEDIN_ADS_SCOPES,
): HttpException {
  return new HttpException(
    {
      detail: `LinkedIn did not grant ${missing.join(', ')}. The LinkedIn app needs the Advertising API product, and the member must accept every permission. Then connect again.`,
      title: 'Missing LinkedIn Ads permissions',
    },
    HttpStatus.BAD_REQUEST,
  );
}

/** LinkedIn answers with a URL-encoded list, such as `r_ads%20rw_ads`. */
export function decodeLinkedInScopeField(scope: unknown): unknown {
  return typeof scope === 'string'
    ? new URLSearchParams(`scope=${scope}`).get('scope')
    : scope;
}

/**
 * Refuse a token LinkedIn says lacks an ads permission. A response that does
 * not name its grants is let through: the account lookup settles it.
 */
export function requireLinkedInAdsScopes(scope: unknown): void {
  if (scope === undefined || scope === null) {
    return;
  }
  const granted = parseGrantedOAuthScopes(scope);
  const missing = LINKEDIN_ADS_SCOPES.filter(
    (required) => !granted.includes(required),
  );
  if (missing.length > 0) {
    throw createLinkedInAdsScopeException(missing);
  }
}
