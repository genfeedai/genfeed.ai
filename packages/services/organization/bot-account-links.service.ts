import type { CredentialPlatform } from '@genfeedai/contracts';
import type {
  IBotAccountLinkChallenge,
  IBotAccountLinkOverview,
  IBotAccountLinkStart,
} from '@genfeedai/contracts/interfaces';
import type { IHttpRequestOptions } from '@genfeedai/contracts/interfaces/utils/http-request-options.interface';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import type { AxiosRequestConfig } from 'axios';

// Settings and the confirm page say what went wrong themselves, so the
// development error modal must not cover them.
const SURFACE_HANDLED_ERRORS: AxiosRequestConfig & IHttpRequestOptions = {
  handledErrorStatuses: [409, 429, 500, 502, 503, 504],
};

/** The chat accounts the signed-in person connected to Genfeed. */
export class BotAccountLinksService extends HTTPBaseService {
  constructor(token: string) {
    super(`${EnvironmentService.apiEndpoint}/bot-account-links`, token);
  }

  static getInstance(token: string): BotAccountLinksService {
    return HTTPBaseService.getBaseServiceInstance(
      BotAccountLinksService,
      token,
    );
  }

  async list(signal?: AbortSignal): Promise<IBotAccountLinkOverview> {
    const response = await this.instance.get<IBotAccountLinkOverview>('', {
      ...SURFACE_HANDLED_ERRORS,
      signal,
    });
    return response.data;
  }

  /** Issue a one-time link the person opens in the chat app. */
  async start(platform: CredentialPlatform): Promise<IBotAccountLinkStart> {
    const response = await this.instance.post<IBotAccountLinkStart>(
      'challenges',
      { platform },
      SURFACE_HANDLED_ERRORS,
    );
    return response.data;
  }

  /** The code travels in the body so it stays out of request logs. */
  async readChallenge(
    code: string,
    signal?: AbortSignal,
  ): Promise<IBotAccountLinkChallenge> {
    const response = await this.instance.post<IBotAccountLinkChallenge>(
      'challenges/status',
      { code },
      { ...SURFACE_HANDLED_ERRORS, signal },
    );
    return response.data;
  }

  async confirm(code: string): Promise<void> {
    await this.instance.post('confirm', { code }, SURFACE_HANDLED_ERRORS);
  }

  /**
   * Discord or Slack sent the person back with its one-time code; the server
   * asks the chat app which account approved and attaches it to the link.
   */
  async claimApprovedAccount(
    code: string,
    authorizationCode: string,
  ): Promise<void> {
    await this.instance.post(
      'approvals',
      { authorizationCode, code },
      SURFACE_HANDLED_ERRORS,
    );
  }

  /** Names the person's own X connection; the server knows the X account. */
  async connectXAccount(credentialId: string): Promise<void> {
    await this.instance.post(
      'x-accounts',
      { credentialId },
      SURFACE_HANDLED_ERRORS,
    );
  }

  async unlink(id: string): Promise<void> {
    await this.instance.delete(encodeURIComponent(id), SURFACE_HANDLED_ERRORS);
  }
}
