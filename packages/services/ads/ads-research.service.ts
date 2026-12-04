import type {
  AdPack,
  AdsChannel,
  AdsDiscoveryQuery,
  AdsDiscoveryResponse,
  AdsResearchDetail,
  AdsResearchFilters,
  AdsResearchPlatform,
  AdsResearchResponse,
  AdsResearchWorkflowResult,
  AdWatchedAdvertiserPollResult,
  AdWatchlistPlatformReadiness,
  CampaignLaunchPrep,
} from '@genfeedai/contracts/interfaces';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import {
  extractResource,
  type JsonApiResponseDocument,
} from '@services/core/json-api';

export interface UnifiedAdAccountOption {
  id: string;
  name: string;
  currency?: string;
  platform?: AdsResearchPlatform;
  status?: string;
  timezone?: string;
}

interface AdDetailParams {
  source: 'public' | 'my_accounts';
  id: string;
  platform?: AdsResearchPlatform;
  channel?: AdsChannel;
  credentialId?: string;
  adAccountId?: string;
  loginCustomerId?: string;
}

interface AdActionInput {
  source: 'public' | 'my_accounts';
  adId: string;
  platform?: AdsResearchPlatform;
  channel?: AdsChannel;
  credentialId?: string;
  adAccountId?: string;
  loginCustomerId?: string;
  brandId?: string;
  brandName?: string;
  industry?: string;
  objective?: string;
}

export class AdsResearchService extends HTTPBaseService {
  constructor(token: string) {
    super(`${EnvironmentService.apiEndpoint}/ads/research`, token);
  }

  public static getInstance(token: string): AdsResearchService {
    return HTTPBaseService.getBaseServiceInstance(
      AdsResearchService,
      token,
    ) as AdsResearchService;
  }

  public async discover(
    query: AdsDiscoveryQuery,
    signal?: AbortSignal,
  ): Promise<AdsDiscoveryResponse> {
    return this.instance
      .get<JsonApiResponseDocument>('discover', { params: query, signal })
      .then((response) => extractResource<AdsDiscoveryResponse>(response.data));
  }

  public async list(filters: AdsResearchFilters): Promise<AdsResearchResponse> {
    return await this.instance
      .get<AdsResearchResponse>('', { params: filters })
      .then((res) => res.data);
  }

  /** Niches the Ads query accepts, independent of the loaded results. */
  public async listIndustries(brandId?: string): Promise<string[]> {
    return await this.instance
      .get<string[]>('industries', { params: { brandId } })
      .then((res) => res.data);
  }

  public async getDetail(params: AdDetailParams): Promise<AdsResearchDetail> {
    const { id, source, ...query } = params;

    return await this.instance
      .get<AdsResearchDetail>(`${source}/${id}`, { params: query })
      .then((res) => res.data);
  }

  /** Per-platform state of the competitor archives the watchlist polls. */
  public async listWatchlistReadiness(): Promise<
    AdWatchlistPlatformReadiness[]
  > {
    return await this.instance
      .get<AdWatchlistPlatformReadiness[]>('watchlist-readiness')
      .then((res) => res.data);
  }

  /** Poll one watched advertiser now, outside the scheduled workflow. */
  public async pollWatchedAdvertiser(
    id: string,
  ): Promise<AdWatchedAdvertiserPollResult> {
    return await this.instance
      .post<AdWatchedAdvertiserPollResult>(`watchlist/${id}/poll`)
      .then((res) => res.data);
  }

  public async generateAdPack(input: AdActionInput): Promise<AdPack> {
    return await this.instance
      .post<AdPack>('ad-pack', input)
      .then((res) => res.data);
  }

  public async createRemixWorkflow(
    input: AdActionInput,
  ): Promise<AdsResearchWorkflowResult> {
    return await this.instance
      .post<AdsResearchWorkflowResult>('remix-workflow', input)
      .then((res) => res.data);
  }

  public async prepareCampaignForReview(
    input: AdActionInput & {
      campaignName?: string;
      createWorkflow?: boolean;
      dailyBudget?: number;
    },
  ): Promise<CampaignLaunchPrep> {
    return await this.instance
      .post<CampaignLaunchPrep>('launch-prep', input)
      .then((res) => res.data);
  }

  public async listAdAccounts(params: {
    platform: AdsResearchPlatform;
    credentialId: string;
    loginCustomerId?: string;
  }): Promise<UnifiedAdAccountOption[]> {
    return await this.instance
      .get<UnifiedAdAccountOption[]>(
        `${EnvironmentService.apiEndpoint}/ads/${params.platform}/accounts`,
        {
          params: {
            credentialId: params.credentialId,
            loginCustomerId: params.loginCustomerId,
          },
        },
      )
      .then((res) => res.data);
  }
}
