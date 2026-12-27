import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import {
  ConnectCredentialDto,
  CreateCredentialVerifyDto,
} from '@api/collections/credentials/dto/create-credential.dto';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { throwIfOAuthCallbackError } from '@api/collections/credentials/utils/oauth-callback-error.util';
import {
  claimOAuthVerifyCredential,
  verifiedOAuthState,
} from '@api/collections/credentials/utils/oauth-verify-claim.util';
import { SocialSourceHistoryImportService } from '@api/collections/social-sources/services/social-source-history-import.service';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import {
  returnBadRequest,
  returnNotFound,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { LinkedInService } from '@api/services/integrations/linkedin/services/linkedin.service';
import { LinkedInAuthorizedSignalsService } from '@api/services/integrations/linkedin/services/linkedin-authorized-signals.service';
import {
  getSafeLinkedInOAuthErrorLog,
  throwMappedLinkedInOAuthError,
} from '@api/services/integrations/linkedin/utils/linkedin-oauth-error.util';
import { ApiKeyScope, CredentialPlatform } from '@genfeedai/contracts';
import {
  buildGrantedScopesCredentialPatch,
  parseGrantedOAuthScopes,
} from '@genfeedai/helpers';
import {
  CredentialOAuthSerializer,
  CredentialSerializer,
} from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('services/linkedin')
export class LinkedInController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    private readonly brandsService: BrandsService,
    private readonly credentialsService: CredentialsService,
    private readonly linkedInService: LinkedInService,
    private readonly linkedInAuthorizedSignalsService: LinkedInAuthorizedSignalsService,
    private readonly historyImportService: SocialSourceHistoryImportService,
  ) {}

  @Post('connect')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async connect(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() createCredentialDto: ConnectCredentialDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    this.loggerService.log(url, createCredentialDto);

    const brand = await this.brandsService.findOne({
      id: createCredentialDto.brandId,
      organizationId: user.organizationId,
    });

    if (!brand) {
      return returnBadRequest({
        detail: 'You do not have access to this brand',
        title: 'Invalid payload',
      });
    }

    try {
      const { state } = await this.credentialsService.beginOAuthForBrand(
        brand,
        user.userId ?? user.id,
        CredentialPlatform.LINKEDIN,
        {
          isConnected: false,
          isHistoryImportRequested:
            createCredentialDto.isHistoryImportRequested,
        },
        createCredentialDto.credentialId,
      );

      const authUrl = await this.linkedInService.generateAuthUrl(state, {
        isMemberAnalyticsRequested:
          createCredentialDto.isMemberAnalyticsRequested,
      });

      return serializeSingle(request, CredentialOAuthSerializer, {
        url: authUrl,
      });
    } catch (error: unknown) {
      this.loggerService.error(
        `${url} failed`,
        getSafeLinkedInOAuthErrorLog(error),
      );
      return throwMappedLinkedInOAuthError(
        error,
        'Failed to initiate LinkedIn OAuth',
      );
    }
  }

  @Post('verify')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async verify(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() createCredentialVerifyDto: CreateCredentialVerifyDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    this.loggerService.log(url, {
      hasCode: Boolean(createCredentialVerifyDto.code),
      hasState: Boolean(createCredentialVerifyDto.state),
    });

    const { code, state } = createCredentialVerifyDto;

    try {
      await throwIfOAuthCallbackError(
        this.credentialsService,
        createCredentialVerifyDto,
        CredentialPlatform.LINKEDIN,
        user,
      );

      if (!code || !state) {
        return returnBadRequest({
          detail: 'Missing code or identifiers',
          title: 'Invalid payload',
        });
      }

      const claim = await claimOAuthVerifyCredential(
        this.credentialsService,
        state,
        CredentialPlatform.LINKEDIN,
        user,
      );
      if (claim?.alreadyConnected) {
        return serializeSingle(request, CredentialSerializer, claim.credential);
      }
      const existingCredential = claim?.credential;

      if (!existingCredential) {
        return returnNotFound('Pending OAuth credential', state);
      }

      const { organizationId } = existingCredential;

      // Exchange code for access token
      const { accessToken, expiresIn, scope } =
        await this.linkedInService.exchangeAuthCodeForAccessToken(code);

      if (!accessToken) {
        return returnBadRequest({
          detail: 'LinkedIn did not return an access token',
          title: 'Token exchange failed',
        });
      }

      const profile = await this.linkedInService.getUserProfile(accessToken);

      // Calculate token expiry
      const expiryDate = new Date();
      expiryDate.setSeconds(expiryDate.getSeconds() + expiresIn);

      // Update the credential with the access token
      // If reconnecting the same account, reactivate previously deleted credential
      let credential = await this.credentialsService.patch(
        existingCredential.id,
        {
          accessToken,
          accessTokenExpiry: expiryDate,
          isConnected: true,
          isDeleted: false, // Reactivate if previously disconnected
          oauthState: verifiedOAuthState(state),
          ...buildGrantedScopesCredentialPatch(scope),
        },
      );

      const profileName = `${profile.firstName} ${profile.lastName}`.trim();
      credential = await this.credentialsService.updateExternalProfile(
        credential.id,
        organizationId,
        {
          avatarUrl: profile.picture,
          // LinkedIn's member OpenID Connect profile has no public vanity
          // handle — only a display name. Never persist the name as a handle.
          handle: undefined,
          id: profile.id,
          name: profileName,
        },
      );

      credential = await this.finalizeConnection({
        accessToken,
        credential,
        grantedScopes: parseGrantedOAuthScopes(scope),
        organizationId,
        url,
      });

      return serializeSingle(request, CredentialSerializer, credential);
    } catch (error: unknown) {
      this.loggerService.error(
        `${url} failed`,
        getSafeLinkedInOAuthErrorLog(error),
      );
      return throwMappedLinkedInOAuthError(
        error,
        'Failed to verify LinkedIn OAuth',
      );
    }
  }

  /**
   * Post-connection work that must never fail the connection itself: refresh
   * the authorized signals snapshot, then queue the import of the member's
   * existing posts. Both are best-effort and logged on failure.
   */
  private async finalizeConnection(params: {
    accessToken: string;
    credential: Awaited<ReturnType<CredentialsService['patch']>>;
    grantedScopes: ReturnType<typeof parseGrantedOAuthScopes>;
    organizationId: string;
    url: string;
  }): Promise<Awaited<ReturnType<CredentialsService['patch']>>> {
    const { accessToken, grantedScopes, organizationId, url } = params;
    let credential = params.credential;
    try {
      await this.linkedInAuthorizedSignalsService.refresh({
        accessToken,
        credentialId: credential.id.toString(),
        force: true,
        grantedScopes,
        organizationId,
      });
      credential =
        (await this.credentialsService.findOne({
          id: credential.id.toString(),
          organizationId,
          platform: CredentialPlatform.LINKEDIN,
        })) ?? credential;
    } catch (signalError: unknown) {
      this.loggerService.warn(
        `${url} authorized signal refresh failed after connection`,
        signalError,
      );
    }
    try {
      await this.historyImportService.scheduleForCredential({
        credentialId: credential.id.toString(),
        organizationId,
      });
    } catch (scheduleError: unknown) {
      this.loggerService.warn(
        `${url} history import scheduling failed after connection`,
        scheduleError,
      );
    }
    return credential;
  }

  @Post(':credentialId/authorized-signals/refresh')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async refreshAuthorizedSignals(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('credentialId') credentialId: string,
  ) {
    await this.linkedInAuthorizedSignalsService.refresh({
      credentialId,
      organizationId: user.organizationId,
    });

    const credential = await this.credentialsService.findOne({
      id: credentialId,
      organizationId: user.organizationId,
      platform: CredentialPlatform.LINKEDIN,
    });

    if (!credential) {
      throw new HttpException(
        {
          detail: 'LinkedIn credential not found',
          title: 'Not found',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    return serializeSingle(request, CredentialSerializer, credential);
  }
}
