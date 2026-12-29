import type {
  IContentPreview,
  IContentPreviewExtendRequest,
  IContentPreviewMintRequest,
  IWarmupAccount,
  IWarmupAccountCreateRequest,
  IWarmupPrepareRequest,
} from '@genfeedai/contracts/interfaces';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import {
  deserializeCollection,
  deserializeResource,
  type JsonApiResponseDocument,
} from '@services/core/json-api';

export class AdminWarmupAccountsService extends HTTPBaseService {
  constructor(token: string) {
    super(`${EnvironmentService.apiEndpoint}/admin/warmup-accounts`, token);
  }

  public static getInstance(token: string): AdminWarmupAccountsService {
    return HTTPBaseService.getBaseServiceInstance(
      AdminWarmupAccountsService,
      token,
    ) as AdminWarmupAccountsService;
  }

  async createWarmupAccount(
    data: IWarmupAccountCreateRequest,
  ): Promise<IWarmupAccount> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      '',
      data,
    );
    return deserializeResource<IWarmupAccount>(response.data);
  }

  async prepareWarmupAccount(
    id: string,
    data: IWarmupPrepareRequest,
  ): Promise<IWarmupAccount> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/prepare`,
      data,
    );
    return deserializeResource<IWarmupAccount>(response.data);
  }

  async getWarmupAccount(
    id: string,
    signal?: AbortSignal,
  ): Promise<IWarmupAccount> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      `/${id}`,
      { signal },
    );
    return deserializeResource<IWarmupAccount>(response.data);
  }

  async getWarmupAccounts(
    query?: { limit?: number; page?: number; search?: string },
    signal?: AbortSignal,
  ): Promise<IWarmupAccount[]> {
    const response = await this.instance.get<JsonApiResponseDocument>('', {
      params: query,
      signal,
    });

    return deserializeCollection<IWarmupAccount>(response.data);
  }

  async inspectInvitation(
    id: string,
    signal?: AbortSignal,
  ): Promise<IWarmupAccount> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      `/${id}/invitation`,
      { signal },
    );
    return deserializeResource<IWarmupAccount>(response.data);
  }

  async sendInvitation(
    id: string,
    signal?: AbortSignal,
  ): Promise<IWarmupAccount> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/invitation/send`,
      undefined,
      { signal },
    );
    return deserializeResource<IWarmupAccount>(response.data);
  }

  async resendInvitation(
    id: string,
    signal?: AbortSignal,
  ): Promise<IWarmupAccount> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/invitation/resend`,
      undefined,
      { signal },
    );
    return deserializeResource<IWarmupAccount>(response.data);
  }

  async revokeInvitation(
    id: string,
    signal?: AbortSignal,
  ): Promise<IWarmupAccount> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/invitation/revoke`,
      undefined,
      { signal },
    );
    return deserializeResource<IWarmupAccount>(response.data);
  }

  /** The only response that carries the link's address. */
  async createPrivateLink(
    id: string,
    data: IContentPreviewMintRequest,
  ): Promise<IContentPreview> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/previews`,
      data,
    );
    return deserializeResource<IContentPreview>(response.data);
  }

  async revokePrivateLink(
    id: string,
    previewId: string,
  ): Promise<IContentPreview> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/previews/${previewId}/revoke`,
    );
    return deserializeResource<IContentPreview>(response.data);
  }

  async extendPrivateLink(
    id: string,
    previewId: string,
    data: IContentPreviewExtendRequest,
  ): Promise<IContentPreview> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/previews/${previewId}/extend`,
      data,
    );
    return deserializeResource<IContentPreview>(response.data);
  }
}
