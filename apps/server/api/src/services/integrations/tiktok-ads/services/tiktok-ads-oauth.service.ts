import type {
  TikTokApiResponse,
  TikTokAuthorizedAdvertisers,
  TikTokOAuthToken,
} from '@api/services/integrations/tiktok-ads/interfaces/tiktok-ads.interface';
import {
  TikTokAdsApiError,
  toTikTokAdsApiError,
} from '@api/services/integrations/tiktok-ads/utils/tiktok-ads-authorization.error';
import { isUnconfiguredSecret } from '@genfeedai/config';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { HttpService } from '@nestjs/axios';
import {
  BadGatewayException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { type AxiosResponse, isAxiosError } from 'axios';
import { firstValueFrom, type Observable } from 'rxjs';

/**
 * Sign-in for TikTok API for Business. Its app is separate from the TikTok app
 * of organic TikTok, so connecting ads leaves the posting login alone.
 */
@Traced()
@Injectable()
export class TikTokAdsOAuthService {
  private readonly AUTH_URL = 'https://business-api.tiktok.com/portal/auth';
  private readonly OAUTH_URL =
    'https://business-api.tiktok.com/open_api/v1.3/oauth2';
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
    private readonly loggerService: LoggerService,
  ) {}

  requireConfigured(): void {
    this.getOAuthConfig();
  }

  generateAuthUrl(state: string): string {
    const params = new URLSearchParams({
      app_id: this.getOAuthConfig().appId,
      redirect_uri: `${this.configService.get('GENFEEDAI_APP_URL')}/oauth/tiktok-ads`,
      state,
    });

    return `${this.AUTH_URL}?${params.toString()}`;
  }

  async exchangeAuthCodeForAccessToken(authCode: string): Promise<string> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const { appId, appSecret } = this.getOAuthConfig();

    const token = await this.request(
      caller,
      this.httpService.post<TikTokApiResponse<TikTokOAuthToken>>(
        `${this.OAUTH_URL}/access_token/`,
        { app_id: appId, auth_code: authCode, secret: appSecret },
      ),
    );
    if (!token.access_token) {
      this.loggerService.error(`${caller} failed: no token in the answer`);
      throw this.unavailable();
    }

    return token.access_token;
  }

  /** Every advertiser the member ticked when they authorized the app. */
  async listAuthorizedAdvertiserIds(accessToken: string): Promise<string[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const { appId, appSecret } = this.getOAuthConfig();

    const advertisers = await this.request(
      caller,
      this.httpService.get<TikTokApiResponse<TikTokAuthorizedAdvertisers>>(
        `${this.OAUTH_URL}/advertiser/get/`,
        {
          headers: { 'Access-Token': accessToken },
          params: { app_id: appId, secret: appSecret },
        },
      ),
    );

    return (advertisers.list ?? []).map(({ advertiser_id }) => advertiser_id);
  }

  /**
   * These requests carry the app secret, and an Axios error carries the
   * request, so a transport failure is neither logged nor rethrown as it is.
   */
  private async request<T>(
    caller: string,
    call: Observable<AxiosResponse<TikTokApiResponse<T>>>,
  ): Promise<T> {
    try {
      const { data: body } = await firstValueFrom(call);
      if (body.code !== 0) {
        throw toTikTokAdsApiError(body.code, body.message, body.request_id);
      }
      return body.data;
    } catch (error: unknown) {
      if (error instanceof TikTokAdsApiError) {
        this.loggerService.warn(`${caller} failed`, {
          code: error.code,
          requestId: error.requestId,
        });
        throw error;
      }

      this.loggerService.error(
        `${caller} failed`,
        isAxiosError(error)
          ? { code: error.code, status: error.response?.status }
          : { name: error instanceof Error ? error.name : typeof error },
      );
      throw this.unavailable();
    }
  }

  private unavailable(): BadGatewayException {
    return new BadGatewayException({
      detail: 'TikTok is temporarily unavailable. Please try again later.',
      title: 'TikTok provider error',
    });
  }

  private getOAuthConfig(): { appId: string; appSecret: string } {
    const appId = this.configService.get('TIKTOK_ADS_APP_ID');
    const appSecret = this.configService.get('TIKTOK_ADS_APP_SECRET');

    if (
      !appId ||
      !appSecret ||
      isUnconfiguredSecret(appId) ||
      isUnconfiguredSecret(appSecret)
    ) {
      throw new ServiceUnavailableException(
        'TikTok Ads OAuth is not configured for this deployment.',
      );
    }

    return { appId, appSecret };
  }
}
