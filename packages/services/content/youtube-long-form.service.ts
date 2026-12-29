import type {
  IAuthenticatedYoutubeLongFormToolResult,
  PublicYoutubeLongFormOutputType,
} from '@genfeedai/contracts/interfaces';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import {
  deserializeResource,
  type JsonApiResponseDocument,
} from '@services/core/json-api';

export class YoutubeLongFormService extends HTTPBaseService {
  constructor(token: string) {
    super(EnvironmentService.apiEndpoint, token);
  }

  static getInstance(token: string): YoutubeLongFormService {
    return HTTPBaseService.getBaseServiceInstance(
      YoutubeLongFormService,
      token,
    ) as YoutubeLongFormService;
  }

  async create(
    uploadToken: string,
    outputType: PublicYoutubeLongFormOutputType,
  ): Promise<IAuthenticatedYoutubeLongFormToolResult> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      '/youtube-long-form',
      { outputType, uploadToken },
    );
    return deserializeResource<IAuthenticatedYoutubeLongFormToolResult>(
      response.data,
    );
  }
}
