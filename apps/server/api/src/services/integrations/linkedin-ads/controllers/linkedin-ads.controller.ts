import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import {
  ConnectCredentialDto,
  CreateCredentialVerifyDto,
} from '@api/collections/credentials/dto/create-credential.dto';
import {
  CredentialsService,
  type PendingOAuthCredential,
} from '@api/collections/credentials/services/credentials.service';
import {
  oauthLogFlags,
  throwIfOAuthCallbackError,
} from '@api/collections/credentials/utils/oauth-callback-error.util';
import { claimOAuthVerifyCredential } from '@api/collections/credentials/utils/oauth-verify-claim.util';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import {
  returnBadRequest,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import {
  getSafeLinkedInOAuthErrorLog,
  throwMappedLinkedInOAuthError,
} from '@api/services/integrations/linkedin/utils/linkedin-oauth-error.util';
import type { LinkedInAdsAccount } from '@api/services/integrations/linkedin-ads/interfaces/linkedin-ads.interface';
import { LinkedInAdsService } from '@api/services/integrations/linkedin-ads/services/linkedin-ads.service';
import { LinkedInAdsOAuthService } from '@api/services/integrations/linkedin-ads/services/linkedin-ads-oauth.service';
import {
  createLinkedInAdsScopeException,
  requireLinkedInAdsScopes,
} from '@api/services/integrations/linkedin-ads/services/linkedin-ads-scopes.util';
import {
  ApiKeyScope,
  CredentialPlatform,
  MemberRole,
} from '@genfeedai/contracts';
import { buildGrantedScopesCredentialPatch } from '@genfeedai/helpers';
import {
  CredentialOAuthSerializer,
  CredentialSerializer,
} from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  Body,
  Controller,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { isAxiosError } from 'axios';
import type { Request } from 'express';

/** What LinkedIn answers when the app lacks the Advertising API product. */
const UNAUTHORIZED_SCOPE_ERROR = 'unauthorized_scope_error';

/**
 * LinkedIn Ads connect/verify. Organic LinkedIn is a separate platform with its
 * own credential row. LinkedIn itself ends a member's earlier tokens when the
 * same app asks for other scopes, so both can only stay connected for one
 * member when Ads has its own LinkedIn app.
 */
@AutoSwagger()
@Controller('services/linkedin-ads')
@UseGuards(RolesGuard)
export class LinkedInAdsController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly brandsService: BrandsService,
    private readonly credentialsService: CredentialsService,
    private readonly linkedInAdsOAuthService: LinkedInAdsOAuthService,
    private readonly linkedInAdsService: LinkedInAdsService,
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
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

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

    try {
      // A deployment without LinkedIn credentials fails before a pending row
      // is written.
      this.linkedInAdsOAuthService.requireConfigured();

      const { state } = await this.credentialsService.beginOAuthForBrand(
        brand,
        user.userId ?? user.id,
        CredentialPlatform.LINKEDIN_ADS,
        { isConnected: false },
      );

      return serializeSingle(request, CredentialOAuthSerializer, {
        url: this.linkedInAdsOAuthService.generateAuthUrl(state),
      });
    } catch (error: unknown) {
      this.loggerService.error(
        `${caller} failed`,
        getSafeLinkedInOAuthErrorLog(error),
      );
      return throwMappedLinkedInOAuthError(
        error,
        'Failed to initiate LinkedIn Ads OAuth',
      );
    }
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

    try {
      // The callback names its brand only through the state, so the key guard
      // cannot check it. This runs before anything writes to the row.
      const state = body.state?.trim();
      const pending = state
        ? await this.credentialsService.findPendingOAuthCredential(
            state,
            CredentialPlatform.LINKEDIN_ADS,
            {
              organizationId: user.organizationId,
              userId: user.userId ?? user.id,
            },
          )
        : null;
      if (pending && !this.canReachBrand(user, pending.brandId)) {
        return this.refuseUnknownCredential();
      }

      await this.throwIfAuthorizationFailed({ ...body, state }, pending);

      if (!body.code || !state) {
        return returnBadRequest({
          detail: 'Missing required OAuth parameters',
          title: 'Invalid payload',
        });
      }

      const claim = await claimOAuthVerifyCredential(
        this.credentialsService,
        state,
        CredentialPlatform.LINKEDIN_ADS,
        {
          organizationId: user.organizationId,
          userId: user.userId ?? user.id,
        },
      );
      if (!claim || !this.canReachBrand(user, claim.credential.brandId)) {
        return this.refuseUnknownCredential();
      }
      if (claim.alreadyConnected) {
        return serializeSingle(request, CredentialSerializer, claim.credential);
      }

      const tokens =
        await this.linkedInAdsOAuthService.exchangeAuthCodeForAccessToken(
          body.code,
        );
      requireLinkedInAdsScopes(tokens.scope);

      const account = await this.findIdentityAccount(tokens.accessToken);
      if (!account) {
        return returnBadRequest({
          detail:
            'This LinkedIn member has no ad account. Ask an account admin for a role in Campaign Manager, then connect again.',
          title: 'No LinkedIn ad account to connect',
        });
      }

      const connected = await this.credentialsService.connectAccount(
        claim.credential.id,
        claim.credential.organizationId,
        {
          // An ad account has a display name, not a public @handle.
          id: account.id,
          name: account.name || 'LinkedIn Ads',
        },
        {
          accessToken: tokens.accessToken,
          accessTokenExpiry: new Date(Date.now() + tokens.expiresIn * 1000),
          ...buildGrantedScopesCredentialPatch(tokens.scope),
        },
      );

      return serializeSingle(request, CredentialSerializer, connected);
    } catch (error: unknown) {
      this.loggerService.error(
        `${caller} failed`,
        getSafeLinkedInOAuthErrorLog(error),
      );
      return throwMappedLinkedInOAuthError(
        error,
        'Failed to verify LinkedIn Ads OAuth',
      );
    }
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

  private refuseUnknownCredential(): never {
    return returnBadRequest({
      detail: 'LinkedIn Ads credential not found',
      title: 'OAuth Error',
    });
  }

  /**
   * Record a refusal on the pending row, and name a missing permission. The
   * shared helper looks rows up by state alone, so it only gets the row this
   * caller was already matched to.
   */
  private async throwIfAuthorizationFailed(
    body: CreateCredentialVerifyDto,
    pending: PendingOAuthCredential | null,
  ): Promise<void> {
    try {
      await throwIfOAuthCallbackError(
        {
          findPendingOAuthCredential: async () => pending,
          patchAll: (filter, patch) =>
            this.credentialsService.patchAll(filter, patch),
        },
        body,
        CredentialPlatform.LINKEDIN_ADS,
      );
    } catch (error: unknown) {
      throw body.error === UNAUTHORIZED_SCOPE_ERROR
        ? createLinkedInAdsScopeException()
        : error;
    }
  }

  /**
   * One token can reach several ad accounts, while a credential shows one.
   * Every ads operation names its own account, so this is only the stable
   * identity: the lowest account id, whatever order LinkedIn answers in.
   */
  private async findIdentityAccount(
    accessToken: string,
  ): Promise<LinkedInAdsAccount | undefined> {
    try {
      const accounts = await this.linkedInAdsService.getAdAccounts(accessToken);
      return accounts.sort(
        (left, right) => Number(left.id) - Number(right.id),
      )[0];
    } catch (error: unknown) {
      if (
        isAxiosError(error) &&
        error.response?.status === HttpStatus.FORBIDDEN
      ) {
        throw createLinkedInAdsScopeException();
      }
      throw error;
    }
  }
}
