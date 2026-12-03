import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import type {
  ConditionalCredentialWriter,
  ServerCredentialStore,
} from '@api/collections/credentials/credentials.port';
import { disconnectBrandAccountUnlessRefreshedByPeer } from '@api/collections/credentials/utils/credential-refresh-disconnect.util';
import { isLinkedInRefreshRejectedError } from '@api/services/integrations/linkedin/utils/linkedin-oauth-error.util';
import { CredentialPlatform } from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';

/**
 * Disconnects a LinkedIn channel whose refresh failed, but only when LinkedIn
 * definitively refused the grant (a network error, a 5xx or a rate limit keeps
 * it connected so the next run retries). LinkedIn's docs do not say whether a
 * refresh retires the refresh token it was given, so a peer's refresh that
 * stored a new token wins over this disconnect; that credential is returned.
 */
export const disconnectAfterRejectedLinkedInRefresh = traced(
  'disconnectAfterRejectedLinkedInRefresh',
  async (options: {
    brandId: string;
    credentials: {
      accessToken?: string | null;
      id: string;
      refreshToken?: string | null;
    };
    error: unknown;
    organizationId: string;
    store: ServerCredentialStore & ConditionalCredentialWriter;
  }): Promise<CredentialDocument | null> => {
    const { credentials, error } = options;
    if (!isLinkedInRefreshRejectedError(error)) {
      return null;
    }

    const { refreshed } = await disconnectBrandAccountUnlessRefreshedByPeer({
      brandId: options.brandId,
      credentialId: credentials.id,
      organizationId: options.organizationId,
      platform: CredentialPlatform.LINKEDIN,
      store: options.store,
      usedAccessToken: credentials.accessToken,
      usedRefreshToken: credentials.refreshToken,
    });

    return refreshed;
  },
);
