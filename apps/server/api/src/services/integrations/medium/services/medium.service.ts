import { OAuthGrantType } from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { HttpService } from '@nestjs/axios';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

interface MediumUser {
  id: string;
  username: string;
  name: string;
  url: string;
  imageUrl: string;
}

interface MediumPost {
  id: string;
  title: string;
  authorId: string;
  tags: string[];
  url: string;
  canonicalUrl: string;
  publishStatus: string;
  publishedAt: number;
  license: string;
  licenseUrl: string;
}

@Traced()
@Injectable()
export class MediumService {
  private readonly constructorName: string = String(this.constructor.name);
  private readonly MEDIUM_API_BASE = 'https://api.medium.com/v1';
  private readonly clientId: string | undefined;
  private readonly clientSecret: string | undefined;
  private readonly redirectUri: string | undefined;

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    private readonly httpService: HttpService,
  ) {
    this.clientId = this.configService.get('MEDIUM_CLIENT_ID');
    this.clientSecret = this.configService.get('MEDIUM_CLIENT_SECRET');
    this.redirectUri = this.configService.get('MEDIUM_REDIRECT_URI');
  }

  /**
   * Generate Medium OAuth URL
   */
  public generateAuthUrl(state: string): string {
    if (!this.clientId || !this.redirectUri) {
      throw new HttpException(
        {
          detail:
            'Medium OAuth configuration is missing. Please set MEDIUM_CLIENT_ID and MEDIUM_REDIRECT_URI environment variables.',
          title: 'Configuration Error',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: 'basicProfile,publishPost',
      state,
    });

    return `https://medium.com/m/oauth/authorize?${params.toString()}`;
  }

  /**
   * Exchange auth code for access token
   */
  public async exchangeAuthCodeForAccessToken(code: string): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
  }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    if (!this.clientId || !this.clientSecret || !this.redirectUri) {
      throw new HttpException(
        {
          detail:
            'Medium OAuth configuration is missing. Please set MEDIUM_CLIENT_ID, MEDIUM_CLIENT_SECRET, and MEDIUM_REDIRECT_URI environment variables.',
          title: 'Configuration Error',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    try {
      const response = await firstValueFrom(
        this.httpService.post(
          'https://api.medium.com/v1/tokens',
          {
            client_id: this.clientId,
            client_secret: this.clientSecret,
            code,
            grant_type: OAuthGrantType.AUTHORIZATION_CODE,
            redirect_uri: this.redirectUri,
          },
          {
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/x-www-form-urlencoded',
            },
          },
        ),
      );

      return {
        accessToken: response.data.access_token,
        expiresIn: response.data.expires_at,
        refreshToken: response.data.refresh_token,
      };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * Get Medium user profile
   */
  public async getUserProfile(accessToken: string): Promise<MediumUser> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const response = await firstValueFrom(
        this.httpService.get(`${this.MEDIUM_API_BASE}/me`, {
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
        }),
      );

      return response.data.data;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * Create a story on the authenticated Medium account. The publish pipeline
   * owns account resolution and persistence; this is only the provider call.
   */
  public async createPost(
    accessToken: string,
    authorId: string,
    input: {
      contentHtml: string;
      publishStatus: 'public' | 'draft' | 'unlisted';
      title: string;
    },
  ): Promise<MediumPost> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const response = await firstValueFrom(
        this.httpService.post(
          `${this.MEDIUM_API_BASE}/users/${encodeURIComponent(authorId)}/posts`,
          {
            content: input.contentHtml,
            contentFormat: 'html',
            publishStatus: input.publishStatus,
            title: input.title,
          },
          {
            headers: {
              Accept: 'application/json',
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
          },
        ),
      );

      return response.data.data;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }
}
