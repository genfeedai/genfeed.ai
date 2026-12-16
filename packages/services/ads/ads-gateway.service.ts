import type {
  AdsEntityResultsParams,
  AdsPlatform,
  UnifiedAd,
  UnifiedAdAccount,
  UnifiedAdSet,
  UnifiedCampaign,
  UnifiedEntityResults,
} from '@genfeedai/contracts/interfaces';
import type { AdsAccountScope } from '@services/ads/ads-gateway.types';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';

/** The ad accounts people already run, read live from the ad platform. */
export class AdsGatewayService extends HTTPBaseService {
  constructor(token: string) {
    super(`${EnvironmentService.apiEndpoint}/ads`, token);
  }

  public static getInstance(token: string): AdsGatewayService {
    return HTTPBaseService.getBaseServiceInstance(
      AdsGatewayService,
      token,
    ) as AdsGatewayService;
  }

  listAccounts(
    platform: AdsPlatform,
    credentialId: string,
    signal?: AbortSignal,
  ): Promise<UnifiedAdAccount[]> {
    return this.read(platform, 'accounts', { credentialId }, signal);
  }

  listCampaigns(
    { platform, ...account }: AdsAccountScope,
    signal?: AbortSignal,
  ): Promise<UnifiedCampaign[]> {
    return this.read(platform, 'campaigns', account, signal);
  }

  listAdSets(
    { platform, ...account }: AdsAccountScope,
    campaignId: string,
    signal?: AbortSignal,
  ): Promise<UnifiedAdSet[]> {
    return this.read(platform, 'adsets', { ...account, campaignId }, signal);
  }

  listAds(
    { platform, ...account }: AdsAccountScope,
    adSetId: string,
    signal?: AbortSignal,
  ): Promise<UnifiedAd[]> {
    return this.read(platform, 'ads', { ...account, adSetId }, signal);
  }

  /** Results for every item on one level. Items with no delivery are absent. */
  listResults(
    { platform, ...account }: AdsAccountScope,
    { timeRange, ...params }: AdsEntityResultsParams,
    signal?: AbortSignal,
  ): Promise<UnifiedEntityResults[]> {
    return this.read(
      platform,
      'results',
      { ...account, ...params, ...timeRange },
      signal,
    );
  }

  private read<T>(
    platform: AdsPlatform,
    resource: string,
    params: Record<string, string | undefined>,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.instance
      .get<T>(`/${platform}/${resource}`, { params, signal })
      .then((response) => response.data);
  }
}
