import { CredentialRefreshRejectedException } from '@api/collections/credentials/credential-refresh-rejected.exception';
import type { CredentialDocument } from '@api/collections/credentials/schemas/credential.schema';
import type { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { disconnectBrandAccountUnlessRefreshedByPeer } from '@api/collections/credentials/utils/credential-refresh-disconnect.util';
import type { CredentialPlatform } from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';
import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * What a failed manual refresh means for the account. Only the provider
 * rejecting the grant disconnects it. Returns the credential a concurrent
 * refresh stored, if one did; otherwise throws a retryable 502 while the
 * account stays connected, or a 401 that asks for a reconnect.
 */
export const resolveFailedCredentialRefresh = traced(
  'resolveFailedCredentialRefresh',
  async ({
    credential,
    credentialsService,
    error,
  }: {
    credential: {
      accessToken?: string | null;
      brandId: string;
      id: string;
      organizationId: string;
      platform: CredentialPlatform;
      refreshToken?: string | null;
    };
    credentialsService: CredentialsService;
    error: unknown;
  }): Promise<CredentialDocument> => {
    const { brandId, id, organizationId, platform } = credential;

    if (error instanceof CredentialRefreshRejectedException) {
      const { refreshed } = await disconnectBrandAccountUnlessRefreshedByPeer({
        brandId,
        credentialId: id,
        organizationId,
        platform,
        store: credentialsService,
        usedAccessToken: credential.accessToken,
        usedRefreshToken: credential.refreshToken,
      });
      if (refreshed) {
        return refreshed;
      }
    } else {
      // Some providers disconnect the account themselves before throwing.
      const current = await credentialsService.findOne({ id, organizationId });
      if (current?.isConnected) {
        throw new HttpException(
          {
            detail: 'The provider could not refresh the token. Try again.',
            title: 'Token Refresh Unavailable',
          },
          HttpStatus.BAD_GATEWAY,
        );
      }
    }

    throw new HttpException(
      {
        detail: 'Failed to refresh token. Please reconnect your account.',
        title: 'Token Refresh Failed',
      },
      HttpStatus.UNAUTHORIZED,
    );
  },
);
