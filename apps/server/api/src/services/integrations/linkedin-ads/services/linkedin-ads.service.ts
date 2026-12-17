import {
  LINKEDIN_REST_BASE_URL,
  LINKEDIN_REST_VERSION,
} from '@api/services/integrations/linkedin/services/linkedin-image-upload.util';
import { getSafeLinkedInOAuthErrorLog } from '@api/services/integrations/linkedin/utils/linkedin-oauth-error.util';
import type {
  LinkedInAdsAccount,
  LinkedInAdsAccountElement,
  LinkedInAdsAnalyticsElement,
  LinkedInAdsCampaign,
  LinkedInAdsCampaignElement,
  LinkedInAdsCampaignGroup,
  LinkedInAdsCampaignGroupElement,
  LinkedInAdsCreative,
  LinkedInAdsCreativeElement,
  LinkedInAdsListResponse,
  LinkedInAdsReportQuery,
  LinkedInAdsReportRow,
} from '@api/services/integrations/linkedin-ads/interfaces/linkedin-ads.interface';
import {
  assertLinkedInAdsId,
  encodeLinkedInAdsUrn,
  toLinkedInAdsCampaign,
  toLinkedInAdsCampaignGroup,
  toLinkedInAdsCreative,
  toLinkedInAdsReportRow,
} from '@api/services/integrations/linkedin-ads/services/linkedin-ads-mapper.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { HttpService } from '@nestjs/axios';
import { BadGatewayException, Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const PAGE_SIZE = 100;

/** Cancelled and removed entities stay out of the lists. */
const CAMPAIGN_GROUP_STATUSES = 'ACTIVE,PAUSED,DRAFT,ARCHIVED';
const CAMPAIGN_STATUSES = 'ACTIVE,PAUSED,DRAFT,ARCHIVED,COMPLETED';
const CREATIVE_STATUSES = 'ACTIVE,PAUSED,DRAFT,ARCHIVED';

const REPORT_FIELDS = [
  'pivotValues',
  'impressions',
  'clicks',
  'costInLocalCurrency',
  'externalWebsiteConversions',
  'conversionValueInLocalCurrency',
].join(',');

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

    return this.withErrorLog(caller, async () => {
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
    });
  }

  async listCampaignGroups(
    accessToken: string,
    accountId: string,
  ): Promise<LinkedInAdsCampaignGroup[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    return this.withErrorLog(caller, async () => {
      const groups = await this.listAll<LinkedInAdsCampaignGroupElement>(
        accessToken,
        `/adAccounts/${assertLinkedInAdsId(accountId)}/adCampaignGroups?q=search&search=(status:(values:List(${CAMPAIGN_GROUP_STATUSES})))`,
      );
      return groups.map(toLinkedInAdsCampaignGroup);
    });
  }

  async listCampaigns(
    accessToken: string,
    accountId: string,
    campaignGroupId: string,
  ): Promise<LinkedInAdsCampaign[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    return this.withErrorLog(caller, async () => {
      const group = encodeLinkedInAdsUrn(
        'sponsoredCampaignGroup',
        campaignGroupId,
      );
      const campaigns = await this.listAll<LinkedInAdsCampaignElement>(
        accessToken,
        `/adAccounts/${assertLinkedInAdsId(accountId)}/adCampaigns?q=search&search=(campaignGroup:(values:List(${group})),status:(values:List(${CAMPAIGN_STATUSES})))`,
      );
      return campaigns.map(toLinkedInAdsCampaign);
    });
  }

  async listCreatives(
    accessToken: string,
    accountId: string,
    campaignId?: string,
  ): Promise<LinkedInAdsCreative[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    return this.withErrorLog(caller, async () => {
      const campaigns = campaignId
        ? `&campaigns=List(${encodeLinkedInAdsUrn('sponsoredCampaign', campaignId)})`
        : '';
      const creatives = await this.listAll<LinkedInAdsCreativeElement>(
        accessToken,
        `/adAccounts/${assertLinkedInAdsId(accountId)}/creatives?q=criteria${campaigns}&intendedStatuses=List(${CREATIVE_STATUSES})`,
      );
      return creatives.map(toLinkedInAdsCreative);
    });
  }

  /**
   * One creative with what its ad shows. LinkedIn returns that only here, never
   * from the creatives finder.
   */
  async getCreative(
    accessToken: string,
    accountId: string,
    creativeId: string,
  ): Promise<LinkedInAdsCreative> {
    const creative = await this.get<LinkedInAdsCreativeElement>(
      accessToken,
      `/adAccounts/${assertLinkedInAdsId(accountId)}/creatives/${encodeLinkedInAdsUrn('sponsoredCreative', creativeId)}?fields=id,campaign,content,intendedStatus,metadata,name`,
    );
    return toLinkedInAdsCreative(creative);
  }

  /**
   * Totals per entity over the whole window, in one request. Entities LinkedIn
   * saw no activity for are absent. The report has no pages.
   */
  async getReport(
    accessToken: string,
    query: LinkedInAdsReportQuery,
  ): Promise<LinkedInAdsReportRow[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    return this.withErrorLog(caller, async () => {
      const facets = [
        `accounts=List(${encodeLinkedInAdsUrn('sponsoredAccount', query.accountId)})`,
      ];
      if (query.campaignGroupId) {
        facets.push(
          `campaignGroups=List(${encodeLinkedInAdsUrn('sponsoredCampaignGroup', query.campaignGroupId)})`,
        );
      }
      if (query.campaignId) {
        facets.push(
          `campaigns=List(${encodeLinkedInAdsUrn('sponsoredCampaign', query.campaignId)})`,
        );
      }
      if (query.creativeId) {
        facets.push(
          `creatives=List(${encodeLinkedInAdsUrn('sponsoredCreative', query.creativeId)})`,
        );
      }

      const report = await this.get<
        LinkedInAdsListResponse<LinkedInAdsAnalyticsElement>
      >(
        accessToken,
        `/adAnalytics?q=analytics&pivot=${query.pivot}&timeGranularity=ALL&dateRange=(start:${this.toReportDate(query.startDate)},end:${this.toReportDate(query.endDate)})&${facets.join('&')}&fields=${REPORT_FIELDS}`,
      );
      return (report.elements ?? []).map(toLinkedInAdsReportRow);
    });
  }

  private toReportDate(date: string): string {
    const [year, month, day] = date.split('-').map(Number);
    return `(year:${year},month:${month},day:${day})`;
  }

  private async withErrorLog<T>(
    caller: string,
    read: () => Promise<T>,
  ): Promise<T> {
    try {
      return await read();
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
