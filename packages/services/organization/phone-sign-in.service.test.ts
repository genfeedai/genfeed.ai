import { openModal } from '@genfeedai/helpers/ui/modal/modal.helper';
import { PhoneSignInService } from '@services/organization/phone-sign-in.service';
import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apiEndpoint: 'https://api.test.com',
    isProduction: false,
  },
}));
vi.mock('@genfeedai/helpers/ui/modal/modal.helper');

describe('PhoneSignInService', () => {
  const adapter = axios.defaults.adapter;

  // The modal opens only in a browser.
  beforeEach(() => vi.stubGlobal('window', {}));

  afterEach(() => {
    vi.unstubAllGlobals();
    axios.defaults.adapter = adapter;
    vi.clearAllMocks();
  });

  function answerWith(status: number) {
    axios.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      throw new AxiosError('Refused', undefined, config, undefined, {
        config,
        data: { errors: [{ detail: 'Refused', status: String(status) }] },
        headers: {},
        status,
        statusText: 'Refused',
      });
    };
  }

  it.each([
    { covers: false, status: 409 },
    { covers: true, status: 418 },
  ])(
    'a $status answer to cancel covers settings with the error modal: $covers',
    async ({ covers, status }) => {
      answerWith(status);
      await expect(
        new PhoneSignInService('token').cancel('request'),
      ).rejects.toBeDefined();
      expect(vi.mocked(openModal).mock.calls.length > 0).toBe(covers);
    },
  );
});
