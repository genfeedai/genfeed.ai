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
  LinkedInAdsCampaignDraft,
  LinkedInAdsCampaignElement,
  LinkedInAdsCampaignGroup,
  LinkedInAdsCampaignGroupChanges,
  LinkedInAdsCampaignGroupDraft,
  LinkedInAdsCampaignGroupElement,
  LinkedInAdsCreative,
  LinkedInAdsCreativeElement,
  LinkedInAdsListResponse,
  LinkedInAdsReportQuery,
  LinkedInAdsReportRow,
  LinkedInAdsTextAdDraft,
} from '@api/services/integrations/linkedin-ads/interfaces/linkedin-ads.interface';
import {
  assertLinkedInAdsId,
  encodeLinkedInAdsUrn,
  readLinkedInAdsCreatedId,
  toLinkedInAdsBudgetField,
  toLinkedInAdsCampaign,
  toLinkedInAdsCampaignGroup,
  toLinkedInAdsCreative,
  toLinkedInAdsReportRow,
  toLinkedInAdsUrn,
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

/** Every create sends this, so nothing Genfeed makes can deliver or spend. */
const NEW_ENTITY_STATUS = 'DRAFT';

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
   * Totals per entity over the whole window, or per day. Entities LinkedIn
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
        `/adAnalytics?q=analytics&pivot=${query.pivot}&timeGranularity=${query.isDaily ? 'DAILY' : 'ALL'}&dateRange=(start:${this.toReportDate(query.startDate)},end:${this.toReportDate(query.endDate)})&${facets.join('&')}&fields=${REPORT_FIELDS}${query.isDaily ? ',dateRange' : ''}`,
      );
      return (report.elements ?? []).map(toLinkedInAdsReportRow);
    });
  }

  async createCampaignGroupDraft(
    accessToken: string,
    accountId: string,
    draft: LinkedInAdsCampaignGroupDraft,
  ): Promise<string> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    return this.withErrorLog(caller, () =>
      this.create(accessToken, accountId, 'adCampaignGroups', {
        account: toLinkedInAdsUrn('sponsoredAccount', accountId),
        name: draft.name,
        objectiveType: draft.objective,
        runSchedule: { start: draft.startAt },
        status: NEW_ENTITY_STATUS,
      }),
    );
  }

  /**
   * A text ad campaign. The bid stays at zero, which LinkedIn accepts on a
   * draft but never delivers: a person sets it in Campaign Manager.
   */
  async createCampaignDraft(
    accessToken: string,
    accountId: string,
    draft: LinkedInAdsCampaignDraft,
  ): Promise<string> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    return this.withErrorLog(caller, () =>
      this.create(accessToken, accountId, 'adCampaigns', {
        ...toLinkedInAdsBudgetField(draft.budget),
        account: toLinkedInAdsUrn('sponsoredAccount', accountId),
        audienceExpansionEnabled: false,
        campaignGroup: toLinkedInAdsUrn(
          'sponsoredCampaignGroup',
          draft.campaignGroupId,
        ),
        connectedTelevisionOnly: false,
        costType: 'CPC',
        creativeSelection: 'OPTIMIZED',
        locale: draft.locale,
        name: draft.name,
        objectiveType: draft.objective,
        offsiteDeliveryEnabled: false,
        politicalIntent: 'NOT_DECLARED',
        runSchedule: {
          start: draft.startAt,
          ...(draft.endAt === undefined ? {} : { end: draft.endAt }),
        },
        status: NEW_ENTITY_STATUS,
        targetingCriteria: draft.targeting,
        type: 'TEXT_AD',
        unitCost: { amount: '0', currencyCode: draft.budget.currency },
      }),
    );
  }

  async createTextAdDraft(
    accessToken: string,
    accountId: string,
    draft: LinkedInAdsTextAdDraft,
  ): Promise<string> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    return this.withErrorLog(caller, () =>
      this.create(accessToken, accountId, 'creatives', {
        campaign: toLinkedInAdsUrn('sponsoredCampaign', draft.campaignId),
        content: {
          textAd: {
            description: draft.description,
            headline: draft.headline,
            landingPage: draft.landingPage,
          },
        },
        intendedStatus: NEW_ENTITY_STATUS,
        name: draft.name,
      }),
    );
  }

  async updateCampaignGroup(
    accessToken: string,
    accountId: string,
    campaignGroupId: string,
    { budget, name, status }: LinkedInAdsCampaignGroupChanges,
  ): Promise<void> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    await this.withErrorLog(caller, () =>
      this.post(
        accessToken,
        `/adAccounts/${assertLinkedInAdsId(accountId)}/adCampaignGroups/${assertLinkedInAdsId(campaignGroupId)}`,
        {
          patch: {
            $set: {
              ...(budget ? toLinkedInAdsBudgetField(budget) : {}),
              ...(name === undefined ? {} : { name }),
              ...(status === undefined ? {} : { status }),
            },
          },
        },
        { 'X-RestLi-Method': 'PARTIAL_UPDATE' },
      ),
    );
  }

  private toReportDate(date: string): string {
    const [year, month, day] = date.split('-').map(Number);
    return `(year:${year},month:${month},day:${day})`;
  }

  private async withErrorLog<T>(
    caller: string,
    request: () => Promise<T>,
  ): Promise<T> {
    try {
      return await request();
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
        headers: this.toHeaders(accessToken),
      }),
    );

    return response.data;
  }

  private async create(
    accessToken: string,
    accountId: string,
    collection: 'adCampaignGroups' | 'adCampaigns' | 'creatives',
    body: Record<string, unknown>,
  ): Promise<string> {
    const headers = await this.post(
      accessToken,
      `/adAccounts/${assertLinkedInAdsId(accountId)}/${collection}`,
      body,
    );
    return readLinkedInAdsCreatedId(headers['x-restli-id']);
  }

  /** Writes answer in headers; LinkedIn sends no body back. */
  private async post(
    accessToken: string,
    path: string,
    body: Record<string, unknown>,
    extraHeaders: Record<string, string> = {},
  ): Promise<Record<string, unknown>> {
    const response = await firstValueFrom(
      this.httpService.post(`${LINKEDIN_REST_BASE_URL}${path}`, body, {
        headers: { ...this.toHeaders(accessToken), ...extraHeaders },
      }),
    );
    return response.headers;
  }

  private toHeaders(accessToken: string): Record<string, string> {
    return {
      Authorization: `Bearer ${accessToken}`,
      'Linkedin-Version': LINKEDIN_REST_VERSION,
      'X-Restli-Protocol-Version': '2.0.0',
    };
  }
}
