import type {
  IPhoneSignInStart,
  IPhoneSignInStatus,
} from '@genfeedai/contracts/interfaces';
import type { IHttpRequestOptions } from '@genfeedai/contracts/interfaces/utils/http-request-options.interface';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import type { AxiosRequestConfig } from 'axios';

// Settings says what went wrong itself, so the development error modal must
// not cover it.
const SURFACE_HANDLED_ERRORS: AxiosRequestConfig & IHttpRequestOptions = {
  handledErrorStatuses: [403, 404, 409, 429, 500, 502, 503, 504],
};

/** Signs the phone app in from this signed-in computer. */
export class PhoneSignInService extends HTTPBaseService {
  constructor(token: string) {
    super(`${EnvironmentService.apiEndpoint}/auth/phone`, token);
  }

  static getInstance(token: string): PhoneSignInService {
    return HTTPBaseService.getBaseServiceInstance(PhoneSignInService, token);
  }

  async start(): Promise<IPhoneSignInStart> {
    const response = await this.instance.post<IPhoneSignInStart>(
      'codes',
      {},
      SURFACE_HANDLED_ERRORS,
    );
    return response.data;
  }

  async readStatus(
    requestId: string,
    signal?: AbortSignal,
  ): Promise<IPhoneSignInStatus> {
    const response = await this.instance.post<IPhoneSignInStatus>(
      'codes/status',
      { requestId },
      { ...SURFACE_HANDLED_ERRORS, signal },
    );
    return response.data;
  }

  async confirm(requestId: string, number: number): Promise<void> {
    await this.instance.post(
      'codes/confirm',
      { number, requestId },
      SURFACE_HANDLED_ERRORS,
    );
  }

  async cancel(requestId: string): Promise<void> {
    await this.instance.post(
      'codes/cancel',
      { requestId },
      SURFACE_HANDLED_ERRORS,
    );
  }
}
