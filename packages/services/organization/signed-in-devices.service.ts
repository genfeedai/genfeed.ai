import type { ISignedInDevice } from '@genfeedai/contracts/interfaces';
import type { IHttpRequestOptions } from '@genfeedai/contracts/interfaces/utils/http-request-options.interface';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import type { AxiosRequestConfig } from 'axios';

// Settings says what went wrong itself, so the development error modal must
// not cover it.
const SURFACE_HANDLED_ERRORS: AxiosRequestConfig & IHttpRequestOptions = {
  handledErrorStatuses: [400, 403, 404, 429, 500, 502, 503, 504],
};

/** Everywhere the signed-in person's account is signed in. */
export class SignedInDevicesService extends HTTPBaseService {
  constructor(token: string) {
    super(`${EnvironmentService.apiEndpoint}/auth/devices`, token);
  }

  static getInstance(token: string): SignedInDevicesService {
    return HTTPBaseService.getBaseServiceInstance(
      SignedInDevicesService,
      token,
    );
  }

  async list(signal?: AbortSignal): Promise<ISignedInDevice[]> {
    const response = await this.instance.get<ISignedInDevice[]>('', {
      ...SURFACE_HANDLED_ERRORS,
      signal,
    });
    return response.data;
  }

  async signOut(deviceId: string): Promise<void> {
    await this.instance.post('sign-out', { deviceId }, SURFACE_HANDLED_ERRORS);
  }

  async signOutOthers(): Promise<void> {
    await this.instance.post('sign-out-others', {}, SURFACE_HANDLED_ERRORS);
  }
}
