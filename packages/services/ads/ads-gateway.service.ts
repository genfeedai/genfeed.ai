import type {
  AdsEntityResultsParams,
  AdsInsightsParams,
  AdsPlatform,
  AdsUpdateResult,
  UnifiedAd,
  UnifiedAdAccount,
  UnifiedAdSet,
  UnifiedCampaign,
  UnifiedEntityResults,
  UnifiedInsights,
  UpdateAdInput,
  UpdateAdSetInput,
  UpdateCampaignInput,
} from '@genfeedai/contracts/interfaces';
import type { AdsAccountScope } from '@services/ads/ads-gateway.types';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';

/** The ad accounts people already run, read and changed live on the ad platform. */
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

  /** The named ads. One the platform no longer returns is absent. */
  listAdsByIds(
    { platform, ...account }: AdsAccountScope,
    adIds: string[],
    signal?: AbortSignal,
  ): Promise<UnifiedAd[]> {
    return this.read(
      platform,
      'ads',
      { ...account, adIds: adIds.join(',') },
      signal,
    );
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

  /** Results of the whole account per day. Days with no delivery are absent. */
  listDailyResults(
    { platform, ...account }: AdsAccountScope,
    { timeRange, ...params }: AdsInsightsParams,
    signal?: AbortSignal,
  ): Promise<UnifiedInsights[]> {
    return this.read(
      platform,
      'daily',
      { ...account, ...params, ...timeRange },
      signal,
    );
  }

  updateCampaign(
    scope: AdsAccountScope,
    id: string,
    changes: UpdateCampaignInput,
  ): Promise<AdsUpdateResult<UnifiedCampaign, UpdateCampaignInput>> {
    return this.update(scope, 'campaigns', id, changes);
  }

  updateAdSet(
    scope: AdsAccountScope,
    id: string,
    changes: UpdateAdSetInput,
  ): Promise<AdsUpdateResult<UnifiedAdSet, UpdateAdSetInput>> {
    return this.update(scope, 'adsets', id, changes);
  }

  updateAd(
    scope: AdsAccountScope,
    id: string,
    changes: UpdateAdInput,
  ): Promise<AdsUpdateResult<UnifiedAd, UpdateAdInput>> {
    return this.update(scope, 'ads', id, changes);
  }

  private update<TEntity, TChanges extends UpdateAdInput>(
    { platform, ...account }: AdsAccountScope,
    resource: string,
    id: string,
    changes: TChanges,
  ): Promise<AdsUpdateResult<TEntity, TChanges>> {
    return this.instance
      .put<AdsUpdateResult<TEntity, TChanges>>(
        `/${platform}/${resource}/${encodeURIComponent(id)}`,
        { ...account, ...changes },
      )
      .then((response) => response.data);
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
