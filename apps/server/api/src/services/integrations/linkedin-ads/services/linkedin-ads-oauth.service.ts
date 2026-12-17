import { getSafeLinkedInOAuthErrorLog } from '@api/services/integrations/linkedin/utils/linkedin-oauth-error.util';
import type { LinkedInAdsOAuthTokens } from '@api/services/integrations/linkedin-ads/interfaces/linkedin-ads.interface';
import {
  decodeLinkedInScopeField,
  LINKEDIN_ADS_SCOPES,
} from '@api/services/integrations/linkedin-ads/services/linkedin-ads-scopes.util';
import { isUnconfiguredSecret } from '@genfeedai/config';
import { readOAuthTokenScopeField } from '@genfeedai/helpers';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AuthClient } from 'linkedin-api-client';

const TRAILING_SLASHES = /\/+$/;

/**
 * Three-legged OAuth for LinkedIn Ads, on the LinkedIn app this deployment
 * already has. The app needs the Advertising API product, and the ads callback
 * registered next to the organic one.
 */
@Traced()
@Injectable()
export class LinkedInAdsOAuthService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
  ) {}

  requireConfigured(): void {
    this.createAuthClient();
  }

  generateAuthUrl(state: string): string {
    return this.createAuthClient().generateMemberAuthorizationUrl(
      LINKEDIN_ADS_SCOPES,
      state,
    );
  }

  async exchangeAuthCodeForAccessToken(
    code: string,
  ): Promise<LinkedInAdsOAuthTokens> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const response =
        await this.createAuthClient().exchangeAuthCodeForAccessToken(code);

      return {
        accessToken: response.access_token,
        expiresIn: response.expires_in,
        scope: decodeLinkedInScopeField(readOAuthTokenScopeField(response)),
      };
    } catch (error: unknown) {
      this.loggerService.error(
        `${caller} failed`,
        getSafeLinkedInOAuthErrorLog(error),
      );
      throw error;
    }
  }

  private createAuthClient(): AuthClient {
    const clientId = this.configService.get('LINKEDIN_CLIENT_ID');
    const clientSecret = this.configService.get('LINKEDIN_CLIENT_SECRET');
    const organicRedirectUri = this.configService.get('LINKEDIN_REDIRECT_URI');

    if (
      !clientId ||
      !clientSecret ||
      !organicRedirectUri ||
      isUnconfiguredSecret(clientId) ||
      isUnconfiguredSecret(clientSecret) ||
      isUnconfiguredSecret(organicRedirectUri)
    ) {
      throw new ServiceUnavailableException(
        'LinkedIn Ads OAuth is not configured for this deployment.',
      );
    }

    return new AuthClient({
      clientId,
      clientSecret,
      // `…/oauth/linkedin` answers the organic flow. The ads flow returns to
      // its sibling, `…/oauth/linkedin-ads`.
      redirectUrl: new URL(
        'linkedin-ads',
        organicRedirectUri.replace(TRAILING_SLASHES, ''),
      ).toString(),
    });
  }
}
