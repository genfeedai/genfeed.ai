import {
  LINKEDIN_REST_BASE_URL,
  LINKEDIN_REST_VERSION,
} from '@api/services/integrations/linkedin/services/linkedin-image-upload.util';
import { getSafeLinkedInOAuthErrorLog } from '@api/services/integrations/linkedin/utils/linkedin-oauth-error.util';
import type {
  LinkedInAdsAccount,
  LinkedInAdsAccountElement,
  LinkedInAdsListResponse,
} from '@api/services/integrations/linkedin-ads/interfaces/linkedin-ads.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { HttpService } from '@nestjs/axios';
import { BadGatewayException, Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const PAGE_SIZE = 100;

@Traced()
@Injectable()
export class LinkedInAdsService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly loggerService: LoggerService,
  ) {}

  /** Every ad account the member holds a role on. */
  async getAdAccounts(accessToken: string): Promise<LinkedInAdsAccount[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const accounts = await this.listAll<LinkedInAdsAccountElement>(
        accessToken,
        '/adAccounts?q=search',
      );

      return accounts.map((account) => ({
        currency: account.currency ?? '',
        id: String(account.id),
        name: account.name ?? '',
        status: account.status ?? '',
      }));
    } catch (error: unknown) {
      this.loggerService.error(
        `${caller} failed`,
        getSafeLinkedInOAuthErrorLog(error),
      );
      throw error;
    }
  }

  /**
   * Read every page of a finder. `path` carries its own query string, because
   * Rest.li's `List(…)` and `(key:value)` syntax must reach LinkedIn unescaped
   * while the values inside it are escaped.
   */
  private async listAll<T>(accessToken: string, path: string): Promise<T[]> {
    const rows: T[] = [];
    let pageToken: string | undefined;

    do {
      const page = await this.get<LinkedInAdsListResponse<T>>(
        accessToken,
        `${path}&pageSize=${PAGE_SIZE}${
          pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''
        }`,
      );
      rows.push(...(page.elements ?? []));

      const nextPageToken = page.metadata?.nextPageToken || undefined;
      if (nextPageToken && nextPageToken === pageToken) {
        throw new BadGatewayException(
          'LinkedIn Ads returned a repeated page token',
        );
      }
      pageToken = nextPageToken;
    } while (pageToken);

    return rows;
  }

  private async get<T>(accessToken: string, path: string): Promise<T> {
    const response = await firstValueFrom(
      this.httpService.get<T>(`${LINKEDIN_REST_BASE_URL}${path}`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Linkedin-Version': LINKEDIN_REST_VERSION,
          'X-Restli-Protocol-Version': '2.0.0',
        },
      }),
    );

    return response.data;
  }
}
