import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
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
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

export interface AdsGatewayAdapterContextInput {
  adAccountId: string;
  credentialId: string;
  loginCustomerId?: string;
}

interface AdsCredentialAuth {
  accessToken: string;
  accessTokenSecret?: string;
  connectedAccountId?: string;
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
  ): Promise<AdsAdapterContext> {
    const { organizationId } = extractRequestContext(user);
    const credentialAuth = await this.resolveCredentialAuth(
      user,
      input.credentialId,
      organizationId,
      platform,
    );

    return {
      ...credentialAuth,
      adAccountId: input.adAccountId,
      brandId: undefined,
      credentialId: input.credentialId,
      // A caller's explicit manager wins; otherwise the one the account was
      // connected through, so a manager-linked client reads without it typed.
      loginCustomerId: input.loginCustomerId ?? credentialAuth.loginCustomerId,
      organizationId,
    };
  }

  private async resolveCredentialAuth(
    user: User,
    credentialId: string,
    organizationId: string,
    platform: AdsPlatform,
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
        externalId: true,
        externalParentId: true,
      },
    );

    if (!credential?.accessToken) {
      throw new UnauthorizedException(
        `Credential ${credentialId} not found or missing access token`,
      );
    }

    if (platform === AdsPlatform.X && !credential.accessTokenSecret) {
      throw new UnauthorizedException(
        `Credential ${credentialId} not found or missing access token secret`,
      );
    }

    return {
      accessToken: EncryptionUtil.decrypt(credential.accessToken),
      accessTokenSecret: credential.accessTokenSecret
        ? EncryptionUtil.decrypt(credential.accessTokenSecret)
        : undefined,
      connectedAccountId: credential.externalId ?? undefined,
      loginCustomerId: credential.externalParentId ?? undefined,
    };
  }
}
