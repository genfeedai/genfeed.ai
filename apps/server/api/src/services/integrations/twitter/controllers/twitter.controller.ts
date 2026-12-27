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
import {
  claimOAuthVerifyCredential,
  verifiedOAuthState,
} from '@api/collections/credentials/utils/oauth-verify-claim.util';
import { SocialSourceHistoryImportService } from '@api/collections/social-sources/services/social-source-history-import.service';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { TwitterAuthorizedSignalsService } from '@api/services/integrations/twitter/services/twitter-authorized-signals.service';
import {
  isTwitterClientAuthError,
  isTwitterOAuthCodeError,
} from '@api/services/integrations/twitter/utils/twitter-api-error.util';
import {
  readTwitterBannerUrl,
  TWITTER_PROFILE_MEDIA_USER_FIELDS,
  toTwitterFullSizeAvatarUrl,
} from '@api/services/integrations/twitter/utils/twitter-profile-media.util';
import { isUnconfiguredSecret } from '@genfeedai/config';
import {
  ApiKeyScope,
  CredentialPlatform,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import { buildGrantedScopesCredentialPatch } from '@genfeedai/helpers';
import {
  CredentialOAuthSerializer,
  CredentialSerializer,
} from '@genfeedai/serializers';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Request } from 'express';
import { TwitterApi, type TwitterApiOAuth2Init } from 'twitter-api-v2';

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('services/twitter')
export class TwitterController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly brandsService: BrandsService,
    private readonly configService: ConfigService,
    private readonly credentialsService: CredentialsService,
    private readonly loggerService: LoggerService,
    private readonly twitterAuthorizedSignalsService: TwitterAuthorizedSignalsService,
    private readonly historyImportService: SocialSourceHistoryImportService,
    private readonly twitterService: TwitterService,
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
      throw new HttpException(
        {
          detail: 'You do not have access to this brand',
          title: 'Invalid payload',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    const oauth = this.getOAuthConfig();

    try {
      const { credential, state } =
        await this.credentialsService.beginOAuthForBrand(
          brand,
          user.userId ?? user.id,
          CredentialPlatform.TWITTER,
          {
            isConnected: false,
            isHistoryImportRequested:
              createCredentialDto.isHistoryImportRequested,
          },
          createCredentialDto.credentialId,
        );

      const client = new TwitterApi({
        clientId: oauth.clientId,
        clientSecret: oauth.clientSecret,
      } as TwitterApiOAuth2Init);

      const { url: authUrl, codeVerifier } = client.generateOAuth2AuthLink(
        oauth.redirectUri,
        {
          scope: [
            'tweet.read',
            'tweet.write',
            'like.write',
            'users.read',
            'media.write',
            'dm.read',
            'offline.access',
          ],
          state,
        },
      );

      await this.credentialsService.patch(credential.id, {
        oauthTokenSecret: codeVerifier,
      });

      return serializeSingle(request, CredentialOAuthSerializer, {
        url: authUrl,
      });
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }
      this.loggerService.error(`${url} failed`, error);
      throw new HttpException(
        {
          detail: 'Failed to initiate Twitter OAuth',
          title: 'Connection Error',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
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

    this.loggerService.log(url, oauthLogFlags(createCredentialVerifyDto));

    const { code, state } = createCredentialVerifyDto;

    try {
      await throwIfOAuthCallbackError(
        this.credentialsService,
        createCredentialVerifyDto,
        CredentialPlatform.TWITTER,
        user,
      );

      if (!code || !state) {
        throw new HttpException(
          {
            detail: 'Missing required OAuth parameters',
            title: 'Invalid payload',
          },
          HttpStatus.BAD_REQUEST,
        );
      }

      const claim = await claimOAuthVerifyCredential(
        this.credentialsService,
        state,
        CredentialPlatform.TWITTER,
        user,
      );
      if (claim?.alreadyConnected) {
        return serializeSingle(request, CredentialSerializer, claim.credential);
      }
      const credential = claim?.credential;

      if (!credential) {
        throw new HttpException(
          { detail: 'Twitter credential not found', title: 'OAuth Error' },
          HttpStatus.BAD_REQUEST,
        );
      }

      const { organizationId } = credential;

      const codeVerifier = this.readCodeVerifier(credential.oauthTokenSecret);
      const oauth = this.getOAuthConfig();
      const client = new TwitterApi({
        clientId: oauth.clientId,
        clientSecret: oauth.clientSecret,
      } as TwitterApiOAuth2Init);

      const {
        client: loggedClient,
        accessToken,
        refreshToken,
        expiresIn,
        scope,
      } = await client.loginWithOAuth2({
        code,
        codeVerifier,
        redirectUri: oauth.redirectUri,
      });

      // Get authenticated user profile
      const { data: me } = await loggedClient.v2.me({
        'user.fields': TWITTER_PROFILE_MEDIA_USER_FIELDS,
      });

      // Update credential with OAuth 2.0 tokens
      let updatedCredential = await this.credentialsService.patch(
        credential.id,
        {
          accessToken,
          accessTokenExpiry: expiresIn
            ? new Date(Date.now() + expiresIn * 1000)
            : undefined,
          isConnected: true,
          isDeleted: false,
          oauthState: verifiedOAuthState(state),
          oauthToken: null,
          oauthTokenSecret: null,
          refreshToken,
          ...buildGrantedScopesCredentialPatch(scope),
        },
      );

      updatedCredential = await this.credentialsService.updateExternalProfile(
        updatedCredential.id,
        organizationId,
        {
          avatarUrl: toTwitterFullSizeAvatarUrl(me.profile_image_url),
          bannerUrl: readTwitterBannerUrl(me),
          handle: me.username,
          id: me.id,
          name: me.name,
        },
      );

      updatedCredential = await this.finalizeConnection({
        accessToken,
        credential: updatedCredential,
        grantedScopes: scope,
        organizationId,
        url,
      });

      return serializeSingle(request, CredentialSerializer, updatedCredential);
    } catch (error: unknown) {
      if (isTwitterOAuthCodeError(error)) {
        this.loggerService.warn(
          `${url} rejected an expired, reused, or mismatched OAuth code`,
        );
        throw new HttpException(
          {
            detail:
              'X authorization expired or was already used. Connect X again.',
            title: 'OAuth Error',
          },
          HttpStatus.BAD_REQUEST,
        );
      }
      if (isTwitterClientAuthError(error)) {
        this.loggerService.error(
          `${url} X rejected this deployment's app credentials`,
          error,
        );
        throw new ServiceUnavailableException({
          detail:
            "X rejected this deployment's app credentials (client id/secret or app type). Check the X developer portal and TWITTER_CLIENT_ID / TWITTER_CLIENT_SECRET.",
          title: 'OAuth Configuration Error',
        });
      }
      if (error instanceof HttpException && error.getStatus() < 500) {
        this.loggerService.warn(`${url} rejected an invalid OAuth callback`);
        throw error;
      }
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * Post-connection work that must never fail the connection itself: refresh
   * the authorized signals snapshot, then queue the import of the account's
   * existing posts. Both are best-effort and logged on failure.
   */
  private async finalizeConnection(params: {
    accessToken: string;
    credential: Awaited<ReturnType<CredentialsService['patch']>>;
    grantedScopes: readonly string[] | string | undefined;
    organizationId: string;
    url: string;
  }): Promise<Awaited<ReturnType<CredentialsService['patch']>>> {
    const { accessToken, grantedScopes, organizationId, url } = params;
    let credential = params.credential;
    try {
      await this.twitterAuthorizedSignalsService.refresh({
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
          platform: toPrismaCredentialPlatform(CredentialPlatform.TWITTER),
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
    await this.twitterAuthorizedSignalsService.refresh({
      credentialId,
      organizationId: user.organizationId,
    });

    const credential = await this.credentialsService.findOne({
      id: credentialId,
      organizationId: user.organizationId,
      platform: toPrismaCredentialPlatform(CredentialPlatform.TWITTER),
    });

    if (!credential) {
      throw new HttpException(
        {
          detail: 'X credential not found',
          title: 'Credential not found',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    return serializeSingle(request, CredentialSerializer, credential);
  }

  @Get('trends')
  async getTrends() {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url);

    try {
      const trends = await this.twitterService.getTrends();
      return trends;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw new HttpException(
        {
          detail:
            error instanceof Error
              ? error.message
              : 'Failed to fetch Twitter trends',
          title: 'Failed to get trends',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /** The stored PKCE code verifier (encrypted via schema setter). */
  private readCodeVerifier(oauthTokenSecret: string | null | undefined) {
    const codeVerifier = oauthTokenSecret
      ? EncryptionUtil.decrypt(oauthTokenSecret)
      : null;

    if (!codeVerifier) {
      throw new HttpException(
        { detail: 'Missing PKCE code verifier', title: 'OAuth Error' },
        HttpStatus.BAD_REQUEST,
      );
    }

    return codeVerifier;
  }

  private getOAuthConfig() {
    const clientId = this.configService.get('TWITTER_CLIENT_ID');
    const clientSecret = this.configService.get('TWITTER_CLIENT_SECRET');
    const redirectUri = this.configService.get('TWITTER_REDIRECT_URI');

    if (
      !clientId ||
      !clientSecret ||
      !redirectUri ||
      isUnconfiguredSecret(clientId) ||
      isUnconfiguredSecret(clientSecret) ||
      isUnconfiguredSecret(redirectUri)
    ) {
      throw new ServiceUnavailableException(
        'X (Twitter) OAuth is not configured for this deployment.',
      );
    }

    return { clientId, clientSecret, redirectUri };
  }
}
