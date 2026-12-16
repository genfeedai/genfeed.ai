import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import {
  returnBadRequest,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { createApiKeyConnectException } from '@api/services/integrations/_shared/api-key-connect-error.util';
import { TikTokAdsConnectDto } from '@api/services/integrations/tiktok-ads/dto/tiktok-ads-connect.dto';
import type { TikTokAdAccount } from '@api/services/integrations/tiktok-ads/interfaces/tiktok-ads.interface';
import { TikTokAdsService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads.service';
import {
  isTikTokAdsAuthorizationError,
  isTikTokAdvertiserDeniedError,
} from '@api/services/integrations/tiktok-ads/utils/tiktok-ads-authorization.error';
import {
  ApiKeyConnectErrorCode,
  ApiKeyScope,
  CredentialPlatform,
  MemberRole,
} from '@genfeedai/contracts';
import { CredentialSerializer } from '@genfeedai/serializers';
import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@Controller('services/tiktok-ads')
@UseGuards(RolesGuard)
export class TikTokAdsController {
  constructor(
    private readonly brandsService: BrandsService,
    private readonly credentialsService: CredentialsService,
    private readonly tikTokAdsService: TikTokAdsService,
  ) {}

  /**
   * Connect one TikTok ad account. The token is stored only once TikTok has
   * answered for that advertiser with it.
   */
  @Post('connect')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async connect(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() body: TikTokAdsConnectDto,
  ) {
    const accessToken = body.accessToken.trim();
    if (!accessToken) {
      return returnBadRequest({
        detail: 'A TikTok access token is required',
        title: 'Invalid payload',
      });
    }

    const brand =
      user.allowedBrandIds && !user.allowedBrandIds.includes(body.brandId)
        ? null
        : await this.brandsService.findOne({
            id: body.brandId,
            organizationId: user.organizationId,
          });
    if (!brand) {
      return returnBadRequest({
        detail: 'You do not have access to this brand',
        title: 'Invalid payload',
      });
    }

    const account = await this.findAdvertiser(accessToken, body.advertiserId);
    if (!account) {
      return returnBadRequest({
        detail:
          'This token cannot read that TikTok advertiser. Check the advertiser ID and the accounts the token was authorized for.',
        title: 'Connect failed',
      });
    }

    const pending = await this.credentialsService.createPendingForBrand(
      brand,
      user.userId ?? user.id,
      CredentialPlatform.TIKTOK_ADS,
      { accessToken },
    );
    const credential = await this.credentialsService.updateExternalProfile(
      pending.id,
      brand.organizationId,
      {
        // An ad account has a display name, not a public @handle.
        handle: undefined,
        id: account.advertiserId,
        name: account.advertiserName,
      },
    );

    return serializeSingle(request, CredentialSerializer, credential);
  }

  /** The service logs the provider failure, without the token. */
  private async findAdvertiser(
    accessToken: string,
    advertiserId: string,
  ): Promise<TikTokAdAccount | undefined> {
    try {
      const accounts = await this.tikTokAdsService.getAdAccounts(accessToken, [
        advertiserId,
      ]);
      return accounts.find((account) => account.advertiserId === advertiserId);
    } catch (error: unknown) {
      if (isTikTokAdvertiserDeniedError(error)) {
        return undefined;
      }
      throw createApiKeyConnectException(
        isTikTokAdsAuthorizationError(error)
          ? ApiKeyConnectErrorCode.KEY_REJECTED
          : ApiKeyConnectErrorCode.UNKNOWN,
      );
    }
  }
}
