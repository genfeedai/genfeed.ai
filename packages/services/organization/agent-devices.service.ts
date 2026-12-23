import type { IAgentDevice } from '@genfeedai/contracts/interfaces';
import type { IHttpRequestOptions } from '@genfeedai/contracts/interfaces/utils/http-request-options.interface';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import type { AxiosRequestConfig } from 'axios';

// Settings says what went wrong itself, so the development error modal must
// not cover it.
const SURFACE_HANDLED_ERRORS: AxiosRequestConfig & IHttpRequestOptions = {
  handledErrorStatuses: [404, 409, 429, 500, 502, 503, 504],
};

/** The computers the signed-in person runs local agents on. */
export class AgentDevicesService extends HTTPBaseService {
  constructor(token: string) {
    super(`${EnvironmentService.apiEndpoint}/agent/devices`, token);
  }

  static getInstance(token: string): AgentDevicesService {
    return HTTPBaseService.getBaseServiceInstance(AgentDevicesService, token);
  }

  async list(signal?: AbortSignal): Promise<IAgentDevice[]> {
    const response = await this.instance.get<{ data: IAgentDevice[] }>('', {
      ...SURFACE_HANDLED_ERRORS,
      signal,
    });
    return response.data.data;
  }

  async turnOffRemoteControl(id: string): Promise<void> {
    await this.instance.delete(
      `${encodeURIComponent(id)}/remote-control`,
      SURFACE_HANDLED_ERRORS,
    );
  }

  async remove(id: string): Promise<void> {
    await this.instance.delete(encodeURIComponent(id), SURFACE_HANDLED_ERRORS);
  }
}
