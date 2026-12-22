import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import {
  isInvalidGrantError,
  refreshWithPolicy,
} from '@api/collections/credentials/utils/credential-refresh-policy.util';
import { CredentialPlatform, OAuthGrantType } from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

@Traced()
@Injectable()
export class SnapchatService {
  private readonly constructorName = String(this.constructor.name);
  private readonly baseUrl = 'https://adsapi.snapchat.com/v1';

  constructor(
    private readonly configService: ConfigService,
    private readonly credentialsService: CredentialsService,
    private readonly loggerService: LoggerService,
    private readonly httpService: HttpService,
  ) {}

  public generateAuthUrl(state: string): string {
    const clientId = this.configService.get('SNAPCHAT_CLIENT_ID');
    const redirectUri = this.configService.get('SNAPCHAT_REDIRECT_URI');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'snapchat-marketing-api',
      state,
    } as Record<string, string>);
    return `https://accounts.snapchat.com/login/oauth2/authorize?${params.toString()}`;
  }

  public async exchangeCodeForToken(code: string): Promise<{
    accessToken: string;
    expiresIn?: number;
    refreshToken?: string;
  }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    try {
      const clientId = this.configService.get('SNAPCHAT_CLIENT_ID');
      const clientSecret = this.configService.get('SNAPCHAT_CLIENT_SECRET');
      const redirectUri = this.configService.get('SNAPCHAT_REDIRECT_URI');

      const auth = Buffer.from(`${clientId}:${clientSecret}`).toString(
        'base64',
      );

      const response = await firstValueFrom(
        this.httpService.post(
          'https://accounts.snapchat.com/login/oauth2/access_token',
          {
            code,
            grant_type: OAuthGrantType.AUTHORIZATION_CODE,
            redirect_uri: redirectUri,
          },
          {
            headers: {
              Authorization: `Basic ${auth}`,
            },
          },
        ),
      );

      this.loggerService.log(`${url} success`, {
        expiresIn: response.data.expires_in,
        hasAccessToken: !!response.data.access_token,
        hasRefreshToken: !!response.data.refresh_token,
      });
      return {
        accessToken: response.data.access_token,
        ...(typeof response.data.expires_in === 'number'
          ? { expiresIn: response.data.expires_in }
          : {}),
        refreshToken: response.data.refresh_token,
      };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  public async refreshToken(
    organizationId: string,
    brandId: string,
    credentialId?: string,
  ): Promise<CredentialDocument> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    try {
      const credential = await this.credentialsService.resolveBrandAccount({
        brandId,
        credentialId,
        // Token repair has to find the row even after a failed refresh
        // flipped `isConnected` off.
        isDisconnectedIncluded: true,
        organizationId,
        platform: CredentialPlatform.SNAPCHAT,
      });

      if (!credential?.refreshToken) {
        throw new Error(
          'Snapchat credential not found or missing refresh token',
        );
      }

      // Decrypt the refresh token before use
      const decryptedRefreshToken = EncryptionUtil.decrypt(
        credential.refreshToken,
      );

      return await refreshWithPolicy({
        brandId,
        credential,
        isRefused: isInvalidGrantError,
        organizationId,
        platform: CredentialPlatform.SNAPCHAT,
        refresh: async () => {
          const clientId = this.configService.get('SNAPCHAT_CLIENT_ID');
          const clientSecret = this.configService.get('SNAPCHAT_CLIENT_SECRET');

          const auth = Buffer.from(`${clientId}:${clientSecret}`).toString(
            'base64',
          );

          const response = await firstValueFrom(
            this.httpService.post(
              'https://accounts.snapchat.com/login/oauth2/access_token',
              {
                grant_type: OAuthGrantType.REFRESH_TOKEN,
                refresh_token: decryptedRefreshToken,
              },
              {
                headers: {
                  Authorization: `Basic ${auth}`,
                },
              },
            ),
          );

          const { access_token, refresh_token, expires_in } = response.data;

          this.loggerService.log(`${url} success`, {
            credentialId: credential.id,
            hasNewRefreshToken: !!refresh_token,
          });

          return this.credentialsService.patch(credential.id, {
            accessToken: access_token,
            accessTokenExpiry: expires_in
              ? new Date(Date.now() + expires_in * 1000)
              : undefined,
            isConnected: true,
            isDeleted: false,
            refreshToken: refresh_token || credential.refreshToken,
          });
        },
        store: this.credentialsService,
      });
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  public async createMedia(
    accessToken: string,
    adAccountId: string,
    mediaUrl: string,
    name: string,
    type: 'IMAGE' | 'VIDEO',
  ): Promise<string> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    try {
      const response = await firstValueFrom(
        this.httpService.post(
          `${this.baseUrl}/adaccounts/${adAccountId}/media`,
          {
            media: [
              {
                media_url: mediaUrl,
                name,
                type,
              },
            ],
          },
          {
            headers: { Authorization: `Bearer ${accessToken}` },
          },
        ),
      );

      const mediaId = response.data?.media?.[0]?.media?.id;
      this.loggerService.log(`${url} success`, { mediaId });
      return mediaId;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  public async publishStory(
    accessToken: string,
    adAccountId: string,
    mediaId: string,
    headline?: string,
  ): Promise<string> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    try {
      const response = await firstValueFrom(
        this.httpService.post(
          `${this.baseUrl}/adaccounts/${adAccountId}/creatives`,
          {
            creatives: [
              {
                ad_account_id: adAccountId,
                headline,
                media_id: mediaId,
                type: 'SNAP_AD',
              },
            ],
          },
          {
            headers: { Authorization: `Bearer ${accessToken}` },
          },
        ),
      );

      const creativeId = response.data?.creatives?.[0]?.creative?.id;
      this.loggerService.log(`${url} success`, { creativeId });
      return creativeId;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  public async getMediaAnalytics(
    organizationId: string,
    brandId: string,
    externalId: string,
  ): Promise<{
    views: number;
    likes: number;
    comments: number;
    impressions?: number;
  }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.warn(
      `${url} Snapchat analytics not fully implemented yet`,
      {
        brandId,
        externalId,
        organizationId,
      },
    );

    return await Promise.resolve({
      comments: 0,
      impressions: 0,
      likes: 0,
      views: 0,
    });
  }
}
