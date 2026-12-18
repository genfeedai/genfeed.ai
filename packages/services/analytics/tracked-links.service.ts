import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import type {
  CreateTrackedLinkInput,
  LinkResults,
  LinkResultsParams,
  TrackedLink,
  TrackedLinkListParams,
  TrackedLinkPage,
} from '@genfeedai/contracts/interfaces';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import {
  deserializeCollection,
  deserializeResource,
  type JsonApiResponseDocument,
} from '@services/core/json-api';

export class TrackedLinksService extends HTTPBaseService {
  constructor(token: string) {
    super(`${EnvironmentService.apiEndpoint}${API_ENDPOINTS.TRACKING}`, token);
  }

  public static getInstance(token: string): TrackedLinksService {
    return HTTPBaseService.getBaseServiceInstance(
      TrackedLinksService,
      token,
    ) as TrackedLinksService;
  }

  public async listLinks(
    params: TrackedLinkListParams,
    signal?: AbortSignal,
  ): Promise<TrackedLinkPage> {
    const response = await this.instance.get<JsonApiResponseDocument>('links', {
      params,
      signal,
    });
    const links = deserializeCollection<TrackedLink>(response.data);
    const pagination = response.data.links?.pagination;
    const total = pagination?.total ?? links.length;
    const limit = pagination?.limit ?? params.limit ?? 20;
    return { links, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  public async createLink(input: CreateTrackedLinkInput): Promise<TrackedLink> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      'links',
      input,
    );
    return deserializeResource<TrackedLink>(response.data);
  }

  /** A paused link stops redirecting; its recorded clicks stay. */
  public async setLinkActive(
    id: string,
    isActive: boolean,
  ): Promise<TrackedLink> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `links/${id}`,
      { isActive },
    );
    return deserializeResource<TrackedLink>(response.data);
  }

  public async getResults(
    params: LinkResultsParams,
    signal?: AbortSignal,
  ): Promise<LinkResults> {
    const response = await this.instance.get<LinkResults>('results', {
      params,
      signal,
    });
    return response.data;
  }
}
