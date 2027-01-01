import type { IAgentWakeTarget } from '@genfeedai/contracts/interfaces';
import type { IHttpRequestOptions } from '@genfeedai/contracts/interfaces/utils/http-request-options.interface';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import {
  deserializeCollection,
  type JsonApiResponseDocument,
} from '@services/core/json-api';
import type { AxiosRequestConfig } from 'axios';

// The form says what went wrong itself, so the development error modal must
// not cover it.
const SURFACE_HANDLED_ERRORS: AxiosRequestConfig & IHttpRequestOptions = {
  handledErrorStatuses: [400, 404, 429, 500, 502, 503, 504],
};

/** The signed-in member's own agent, which Genfeed wakes through a link. */
export class AgentWakeService extends HTTPBaseService {
  constructor(token: string) {
    super(`${EnvironmentService.apiEndpoint}/notifications/agent-wake`, token);
  }

  static getInstance(token: string): AgentWakeService {
    return HTTPBaseService.getBaseServiceInstance(AgentWakeService, token);
  }

  async find(signal?: AbortSignal): Promise<IAgentWakeTarget | null> {
    const response = await this.instance.get<JsonApiResponseDocument>('', {
      ...SURFACE_HANDLED_ERRORS,
      signal,
    });
    return deserializeCollection<IAgentWakeTarget>(response.data)[0] ?? null;
  }

  async save(input: { key: string; url: string }): Promise<void> {
    await this.instance.put('', input, SURFACE_HANDLED_ERRORS);
  }

  async remove(): Promise<void> {
    await this.instance.delete('', SURFACE_HANDLED_ERRORS);
  }

  /** Wakes the agent now; rejects when the agent does not accept it. */
  async test(): Promise<void> {
    await this.instance.post('test', undefined, SURFACE_HANDLED_ERRORS);
  }
}
