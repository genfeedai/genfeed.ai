import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { extractRequestContext } from '@api/helpers/utils/auth/auth.util';
import { mapAdsCredentialPlatform } from '@api/services/ads-gateway/ads-credential-platform.util';
import { toPrismaCredentialPlatform } from '@genfeedai/contracts';
import {
  type AdsAdapterContext,
  AdsPlatform,
  adsPlatformValues,
  isAdsPlatform,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

/** A 401 would tell someone who is signed in to sign in again. */
export const ADS_LOGIN_NOT_CONNECTED =
  'This ads login is not connected. Reconnect it and try again.';

export interface AdsGatewayAdapterContextInput {
  adAccountId: string;
  credentialId: string;
  loginCustomerId?: string;
}

interface AdsCredentialAuth {
  brandId?: string;
  pageId?: string;
  accessToken: string;
  accessTokenSecret?: string;
  /** Google Ads: the manager a client account was reached through. */
  loginCustomerId?: string;
}

@Traced()
@Injectable()
export class AdsGatewayRequestContextService {
  constructor(private readonly credentialsService: CredentialsService) {}

  validatePlatform(platform: string): AdsPlatform {
    if (!isAdsPlatform(platform)) {
      throw new BadRequestException(
        `Invalid platform: ${platform}. Must be one of: ${adsPlatformValues.join(', ')}`,
      );
    }

    return platform;
  }

  async createAdapterContext(
    user: User,
    platform: AdsPlatform,
    input: AdsGatewayAdapterContextInput,
    mode: 'read' | 'write' = 'read',
  ): Promise<AdsAdapterContext> {
    const { organizationId } = extractRequestContext(user);
    const credentialAuth = await this.resolveCredentialAuth(
      user,
      input.credentialId,
      organizationId,
      platform,
      mode,
    );

    return {
      ...credentialAuth,
      adAccountId: input.adAccountId,
      credentialId: input.credentialId,
      // A caller's explicit manager wins; otherwise the one the account was
      // connected through, so a manager-linked client reads without it typed.
      loginCustomerId: input.loginCustomerId ?? credentialAuth.loginCustomerId,
      organizationId,
    };
  }

  async metaDraftContext(user: User, credentialId: string) {
    const { organizationId, userId } = extractRequestContext(user);
    const { accessToken, brandId, pageId } = await this.resolveCredentialAuth(
      user,
      credentialId,
      organizationId,
      AdsPlatform.META,
      'write',
    );
    if (!brandId || !pageId)
      throw new BadRequestException(
        'Select a Facebook Page connected to a brand.',
      );
    return { accessToken, brandId, pageId, organizationId, userId };
  }

  private async resolveCredentialAuth(
    user: User,
    credentialId: string,
    organizationId: string,
    platform: AdsPlatform,
    mode: 'read' | 'write',
  ): Promise<AdsCredentialAuth> {
    const credential = await this.credentialsService.findOneSelect(
      {
        id: credentialId,
        isConnected: true,
        isDeleted: false,
        organizationId,
        platform: toPrismaCredentialPlatform(
          mapAdsCredentialPlatform(platform),
        ),
        ...brandRestrictionWhere(user),
      },
      {
        accessToken: true,
        accessTokenSecret: true,
        externalParentId: true,
        brandId: true,
        externalId: true,
        grantedScopes: true,
        grantedScopesCapturedAt: true,
      },
    );

    if (!credential?.accessToken) {
      throw new NotFoundException({ message: ADS_LOGIN_NOT_CONNECTED });
    }

    if (
      mode === 'write' &&
      platform === AdsPlatform.META &&
      (!credential.grantedScopesCapturedAt ||
        !credential.grantedScopes?.includes('ads_management'))
    ) {
      throw new ForbiddenException({
        code: 'META_ADS_MANAGEMENT_REQUIRED',
        message: 'Reconnect Meta and grant ads_management to change ads.',
      });
    }

    if (platform === AdsPlatform.X && !credential.accessTokenSecret) {
      throw new NotFoundException({ message: ADS_LOGIN_NOT_CONNECTED });
    }

    return {
      ...(mode === 'write' && platform === AdsPlatform.META
        ? {
            brandId: credential.brandId ?? undefined,
            pageId: credential.externalId ?? undefined,
          }
        : {}),
      accessToken: EncryptionUtil.decrypt(credential.accessToken),
      accessTokenSecret: credential.accessTokenSecret
        ? EncryptionUtil.decrypt(credential.accessTokenSecret)
        : undefined,
      loginCustomerId: credential.externalParentId ?? undefined,
    };
  }
}
