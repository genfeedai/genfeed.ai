import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import {
  ConnectCredentialDto,
  CreateCredentialVerifyDto,
} from '@api/collections/credentials/dto/create-credential.dto';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import {
  oauthLogFlags,
  throwIfOAuthCallbackError,
} from '@api/collections/credentials/utils/oauth-callback-error.util';
import { claimOAuthVerifyCredential } from '@api/collections/credentials/utils/oauth-verify-claim.util';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import {
  returnBadRequest,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import type { TikTokAdAccount } from '@api/services/integrations/tiktok-ads/interfaces/tiktok-ads.interface';
import { TikTokAdsService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads.service';
import { TikTokAdsOAuthService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads-oauth.service';
import { TikTokAdsApiError } from '@api/services/integrations/tiktok-ads/utils/tiktok-ads-authorization.error';
import {
  ApiKeyScope,
  CredentialPlatform,
  MemberRole,
} from '@genfeedai/contracts';
import {
  CredentialOAuthSerializer,
  CredentialSerializer,
} from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  BadGatewayException,
  Body,
  Controller,
  HttpException,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('services/tiktok-ads')
@UseGuards(RolesGuard)
export class TikTokAdsController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly brandsService: BrandsService,
    private readonly credentialsService: CredentialsService,
    private readonly tikTokAdsOAuthService: TikTokAdsOAuthService,
    private readonly tikTokAdsService: TikTokAdsService,
    private readonly loggerService: LoggerService,
  ) {}

  @Post('connect')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async connect(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() body: ConnectCredentialDto,
  ) {
    const brand = this.canReachBrand(user, body.brandId)
      ? await this.brandsService.findOne({
          id: body.brandId,
          isDeleted: false,
          organizationId: user.organizationId,
        })
      : null;
    if (!brand) {
      return returnBadRequest({
        detail: 'You do not have access to this brand',
        title: 'Invalid payload',
      });
    }

    // A deployment without TikTok Ads credentials fails before a pending row
    // is written.
    this.tikTokAdsOAuthService.requireConfigured();

    const { state } = await this.credentialsService.beginOAuthForBrand(
      brand,
      user.userId ?? user.id,
      CredentialPlatform.TIKTOK_ADS,
      { isConnected: false },
    );

    return serializeSingle(request, CredentialOAuthSerializer, {
      url: this.tikTokAdsOAuthService.generateAuthUrl(state),
    });
  }

  @Post('verify')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async verify(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() body: CreateCredentialVerifyDto,
  ) {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(caller, oauthLogFlags(body));

    const state = body.state?.trim();
    await throwIfOAuthCallbackError(
      this.credentialsService,
      { ...body, state },
      CredentialPlatform.TIKTOK_ADS,
      user,
    );
    if (!body.code || !state) {
      return returnBadRequest({
        detail: 'Missing required OAuth parameters',
        title: 'Invalid payload',
      });
    }

    const claim = await claimOAuthVerifyCredential(
      this.credentialsService,
      state,
      CredentialPlatform.TIKTOK_ADS,
      user,
    );
    if (!claim) {
      return returnBadRequest({
        detail: 'TikTok Ads credential not found',
        title: 'OAuth Error',
      });
    }
    if (claim.alreadyConnected) {
      return serializeSingle(request, CredentialSerializer, claim.credential);
    }

    const { accessToken, account } = await this.authorize(body.code);
    if (!account) {
      return returnBadRequest({
        detail:
          'This TikTok login shared no ad account. Connect again and select at least one advertiser.',
        title: 'No TikTok ad account to connect',
      });
    }

    // TikTok names no expiry for an advertiser token. It ends when the
    // advertiser cancels the authorization, and reads then ask to reconnect.
    const connected = await this.credentialsService.connectAccount(
      claim.credential.id,
      claim.credential.organizationId,
      {
        // An ad account has a display name, not a public @handle.
        id: account.advertiserId,
        name: account.advertiserName || 'TikTok Ads',
      },
      { accessToken },
    );

    return serializeSingle(request, CredentialSerializer, connected);
  }

  /** A brand-restricted API key reaches its own brands only. */
  private canReachBrand(
    user: User,
    brandId: string | null | undefined,
  ): boolean {
    return (
      !user.allowedBrandIds ||
      (Boolean(brandId) && user.allowedBrandIds.includes(String(brandId)))
    );
  }

  /**
   * One token can reach several advertisers, while a credential shows one.
   * Every ads operation names its own account, so this is only the stable
   * identity: the lowest advertiser id, whatever order TikTok answers in.
   * The ids have more digits than a number holds, so they compare as text.
   */
  private async authorize(
    code: string,
  ): Promise<{ accessToken: string; account?: TikTokAdAccount }> {
    try {
      const accessToken =
        await this.tikTokAdsOAuthService.exchangeAuthCodeForAccessToken(code);
      const advertiserIds =
        await this.tikTokAdsOAuthService.listAuthorizedAdvertiserIds(
          accessToken,
        );
      const accounts = await this.tikTokAdsService.getAdAccounts(
        accessToken,
        advertiserIds,
      );
      const [account] = accounts.sort((left, right) =>
        left.advertiserId.localeCompare(right.advertiserId, 'en', {
          numeric: true,
        }),
      );
      return { accessToken, account };
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }
      if (error instanceof TikTokAdsApiError) {
        return returnBadRequest({
          detail: 'TikTok rejected the authorization. Please connect again.',
          title: 'TikTok authorization failed',
        });
      }
      // The services already logged the failure, without the token.
      throw new BadGatewayException({
        detail: 'TikTok is temporarily unavailable. Please try again later.',
        title: 'TikTok provider error',
      });
    }
  }
}
