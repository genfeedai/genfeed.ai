import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import { CredentialRefreshRejectedException } from '@api/collections/credentials/credential-refresh-rejected.exception';
import type {
  ConditionalCredentialWriter,
  ServerCredentialStore,
} from '@api/collections/credentials/credentials.port';
import { disconnectBrandAccountUnlessRefreshedByPeer } from '@api/collections/credentials/utils/credential-refresh-disconnect.util';
import type { CredentialPlatform } from '@genfeedai/contracts';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { traced } from '@libs/tracing/traced';

/** True when a token endpoint answered with OAuth's `invalid_grant` (RFC 6749 §5.2). */
export function isInvalidGrantError(error: unknown): boolean {
  if (!isRecord(error) || !isRecord(error.response)) return false;
  const { data } = error.response;
  return isRecord(data) && data.error === 'invalid_grant';
}

type RefreshPolicyOptions<TResult> = {
  brandId: string;
  /** The account the refresh loaded, with the tokens it is about to send. */
  credential: {
    accessToken?: string | null;
    id: string;
    refreshToken?: string | null;
  };
  /** True only when the provider definitively refused the grant. */
  isRefused: (error: unknown) => boolean;
  organizationId: string;
  platform: CredentialPlatform;
  refresh: () => Promise<TResult>;
  store: ServerCredentialStore & ConditionalCredentialWriter;
};

/**
 * Runs a token refresh. A failure that is not a refusal (network error, 5xx,
 * rate limit, bad app configuration) is rethrown and leaves the account
 * connected. A refused grant disconnects it and throws
 * `CredentialRefreshRejectedException`, unless a concurrent refresh stored a
 * new token, in which case that credential is returned.
 */
export const refreshWithPolicy = traced(
  'refreshWithPolicy',
  async <TResult>(
    options: RefreshPolicyOptions<TResult>,
  ): Promise<TResult | CredentialDocument> => {
    try {
      return await options.refresh();
    } catch (error: unknown) {
      if (!options.isRefused(error)) {
        throw error;
      }

      const { credential } = options;
      const { refreshed } = await disconnectBrandAccountUnlessRefreshedByPeer({
        brandId: options.brandId,
        credentialId: credential.id,
        organizationId: options.organizationId,
        platform: options.platform,
        store: options.store,
        usedAccessToken: credential.accessToken,
        usedRefreshToken: credential.refreshToken,
      });
      if (refreshed) {
        return refreshed;
      }

      throw new CredentialRefreshRejectedException(
        `The ${options.platform} grant was refused; reconnect the account`,
        { cause: error },
      );
    }
  },
);
