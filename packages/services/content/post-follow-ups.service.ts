import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import type {
  CreatePostFollowUpInput,
  IPostFollowUp,
  UpdatePostFollowUpInput,
} from '@genfeedai/contracts/interfaces';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import {
  extractCollection,
  extractResource,
  type JsonApiResponseDocument,
} from '@services/core/json-api';

export class PostFollowUpsService extends HTTPBaseService {
  constructor(token: string) {
    super(
      `${EnvironmentService.apiEndpoint}${API_ENDPOINTS.POST_FOLLOW_UPS}`,
      token,
    );
  }

  public static getInstance(token: string): PostFollowUpsService {
    return HTTPBaseService.getBaseServiceInstance(
      PostFollowUpsService,
      token,
    ) as PostFollowUpsService;
  }

  async findAll(
    query: { brandId: string; sourcePostId?: string; status?: string },
    signal?: AbortSignal,
  ): Promise<IPostFollowUp[]> {
    const response = await this.instance.get<JsonApiResponseDocument>('', {
      params: query,
      signal,
    });
    return extractCollection<IPostFollowUp>(response.data);
  }

  async post(input: CreatePostFollowUpInput): Promise<IPostFollowUp> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      '',
      input,
    );
    return extractResource<IPostFollowUp>(response.data);
  }

  async patch(
    id: string,
    input: UpdatePostFollowUpInput,
  ): Promise<IPostFollowUp> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/${id}`,
      input,
    );
    return extractResource<IPostFollowUp>(response.data);
  }

  /** Approves exactly what the person reviewed; a changed follow-up is refused. */
  async approve(id: string, reviewFingerprint: string): Promise<IPostFollowUp> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/approve`,
      { reviewFingerprint },
    );
    return extractResource<IPostFollowUp>(response.data);
  }

  async resolveManual(
    id: string,
    outcome: 'posted' | 'skipped',
  ): Promise<IPostFollowUp> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/resolve-manual`,
      { outcome },
    );
    return extractResource<IPostFollowUp>(response.data);
  }

  async cancel(id: string): Promise<IPostFollowUp> {
    const response = await this.instance.delete<JsonApiResponseDocument>(
      `/${id}`,
    );
    return extractResource<IPostFollowUp>(response.data);
  }
}
