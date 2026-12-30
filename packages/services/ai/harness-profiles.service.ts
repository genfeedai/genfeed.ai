import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import type {
  ICreateHarnessProfilePayload,
  IHarnessProfile,
  IHarnessRuleRewrite,
} from '@genfeedai/contracts/interfaces';
import { HarnessProfile } from '@genfeedai/models/ai/harness-profile.model';
import { BaseService } from '@services/core/base.service';
import type { JsonApiResponseDocument } from '@services/core/json-api';

export class HarnessProfilesService extends BaseService<HarnessProfile> {
  constructor(token: string) {
    super(API_ENDPOINTS.HARNESS_PROFILES, token, HarnessProfile);
  }

  public static getInstance(token: string): HarnessProfilesService {
    return BaseService.getDataServiceInstance(HarnessProfilesService, token);
  }

  public async findForBrand(brandId: string): Promise<HarnessProfile[]> {
    return await this.instance
      .get<JsonApiResponseDocument>('', { params: { brandId } })
      .then((res) => this.mapMany(res.data));
  }

  public async createForBrand(
    data: ICreateHarnessProfilePayload,
  ): Promise<HarnessProfile> {
    return await this.instance
      .post<JsonApiResponseDocument>('', data)
      .then((res) => this.mapOne(res.data));
  }

  public async updateProfile(
    id: string,
    data: Partial<IHarnessProfile>,
  ): Promise<HarnessProfile> {
    return await this.instance
      .patch<JsonApiResponseDocument>(`/${id}`, data)
      .then((res) => this.mapOne(res.data));
  }

  /**
   * Promote top performers into brand content memory (pgvector winners).
   */
  public async promoteWinners(params: {
    brandId: string;
    limit?: number;
    platform?: string;
  }): Promise<{
    contextBaseId: string;
    promoted: number;
    skipped: number;
  }> {
    const response = await this.instance.post<{
      contextBaseId: string;
      promoted: number;
      skipped: number;
    }>('/promote-winners', params);
    return response.data;
  }

  /**
   * Short brand rules suggested by a correction. Saves nothing; the user
   * accepts a rule with {@link saveRules}.
   */
  public async proposeRules(
    params: {
      edited?: string;
      original?: string;
      reason?: string;
    },
    signal?: AbortSignal,
  ): Promise<string[]> {
    const response = await this.instance.post<{ proposals: string[] }>(
      '/rule-proposals',
      params,
      { signal },
    );
    return response.data.proposals;
  }

  /** Saves rules the user accepted to the brand's content rules. */
  public async saveRules(params: {
    brandId: string;
    rules: string[];
  }): Promise<{ added: string[]; guardrails: string[]; profileId: string }> {
    const response = await this.instance.post<{
      added: string[];
      guardrails: string[];
      profileId: string;
    }>('/rules', params);
    return response.data;
  }

  /** The better rule suggested after repeated refusals, when one is waiting. */
  public async findRuleRewrite(
    brandId: string,
    signal?: AbortSignal,
  ): Promise<IHarnessRuleRewrite | null> {
    const response = await this.instance.get<{
      proposal: IHarnessRuleRewrite | null;
    }>('/rule-rewrite', { params: { brandId }, signal });
    return response.data.proposal;
  }

  public async acceptRuleRewrite(params: {
    brandId: string;
    proposalId: string;
  }): Promise<void> {
    await this.instance.post('/rule-rewrite/accept', params);
  }

  public async dismissRuleRewrite(params: {
    brandId: string;
    proposalId: string;
  }): Promise<void> {
    await this.instance.post('/rule-rewrite/dismiss', params);
  }
}
