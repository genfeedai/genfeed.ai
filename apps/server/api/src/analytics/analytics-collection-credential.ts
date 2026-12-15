import { ANALYTICS_AUTHENTICATION_FAILED_CODE } from '@api/analytics/analytics-collection-state';
import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import type { CredentialPlatform } from '@genfeedai/contracts';
import { fromPrismaCredentialPlatform } from '@genfeedai/contracts';

export type AnalyticsCollectionCredentialResolution =
  | { credentialId: string; kind: 'exact' }
  | { credentialId: string; kind: 'legacy_resolved' }
  | { kind: 'ambiguous' }
  | { kind: 'missing' }
  | { kind: 'mismatch' };

const ANALYTICS_ACCOUNT_AMBIGUOUS_FAILURE = {
  code: 'analytics.account_ambiguous',
  isRetryable: false,
  message:
    'Analytics could not choose an account because more than one connected credential matches this post.',
} as const;

const ANALYTICS_ACCOUNT_MISSING_FAILURE = {
  code: 'analytics.account_missing',
  isRetryable: false,
  message: 'Analytics could not find a connected account for this post.',
} as const;

const ANALYTICS_ACCOUNT_MISMATCH_FAILURE = {
  code: 'analytics.account_mismatch',
  isRetryable: false,
  message:
    'The post credential does not belong to this organization, brand, and platform.',
} as const;

export function isAnalyticsAttributionFailure(code: string): boolean {
  return (
    code === ANALYTICS_ACCOUNT_AMBIGUOUS_FAILURE.code ||
    code === ANALYTICS_ACCOUNT_MISSING_FAILURE.code ||
    code === ANALYTICS_ACCOUNT_MISMATCH_FAILURE.code
  );
}

/**
 * The account is the problem, not the post: reconnecting it makes the post
 * measurable again, so the post must never be switched off for it.
 */
export function isAnalyticsAccountFailure(code: string): boolean {
  return (
    code === ANALYTICS_AUTHENTICATION_FAILED_CODE ||
    isAnalyticsAttributionFailure(code)
  );
}

/** Failures that connecting the post's account can resolve. */
export const RECONNECT_RESOLVED_FAILURE_CODES = [
  ANALYTICS_AUTHENTICATION_FAILED_CODE,
  ANALYTICS_ACCOUNT_MISSING_FAILURE.code,
] as const;

export interface AnalyticsCollectionCredentialLookup {
  findConnectedAccounts(
    organizationId: string,
    brandId: string,
    platform: CredentialPlatform,
  ): Promise<Pick<CredentialDocument, 'id'>[]>;
  findOne(query: {
    id: string;
    isDeleted: false;
    organizationId: string;
  }): Promise<Pick<
    CredentialDocument,
    'brandId' | 'id' | 'organizationId' | 'platform'
  > | null>;
}

export async function resolveAnalyticsCollectionCredential(options: {
  brandId: string;
  credentialId?: string;
  lookup: AnalyticsCollectionCredentialLookup;
  organizationId: string;
  platform: CredentialPlatform;
}): Promise<AnalyticsCollectionCredentialResolution> {
  if (options.credentialId) {
    const named = await options.lookup.findOne({
      id: options.credentialId,
      isDeleted: false,
      organizationId: options.organizationId,
    });

    if (
      !named ||
      named.brandId !== options.brandId ||
      named.organizationId !== options.organizationId ||
      fromPrismaCredentialPlatform(named.platform) !== options.platform
    ) {
      return { kind: 'mismatch' };
    }

    return { credentialId: named.id, kind: 'exact' };
  }

  const accounts = await options.lookup.findConnectedAccounts(
    options.organizationId,
    options.brandId,
    options.platform,
  );

  if (accounts.length === 0) {
    return { kind: 'missing' };
  }

  if (accounts.length > 1) {
    return { kind: 'ambiguous' };
  }

  const [account] = accounts;
  if (!account) {
    return { kind: 'missing' };
  }

  return { credentialId: account.id, kind: 'legacy_resolved' };
}

export function attributionFailureFor(
  kind: 'ambiguous' | 'missing' | 'mismatch',
) {
  if (kind === 'ambiguous') {
    return ANALYTICS_ACCOUNT_AMBIGUOUS_FAILURE;
  }
  if (kind === 'missing') {
    return ANALYTICS_ACCOUNT_MISSING_FAILURE;
  }
  return ANALYTICS_ACCOUNT_MISMATCH_FAILURE;
}
