import { TikTokAdsOAuthService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads-oauth.service';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AxiosError } from 'axios';
import { of, throwError } from 'rxjs';

// The unit setup replaces axios; this spec needs its real error.
vi.unmock('axios');

const CONFIG: Record<string, string> = {
  GENFEEDAI_APP_URL: 'https://app.example.com',
  TIKTOK_ADS_APP_ID: 'app-id',
  TIKTOK_ADS_APP_SECRET: 'app-secret',
};

interface TikTokRequest {
  params?: Record<string, string>;
  headers?: Record<string, string>;
}

/** A TikTok that knows one app, one code and one token. */
function createTikTok(answers: { token?: object; transport?: Error } = {}) {
  const reply = (code: number, message: string, data: object = {}) =>
    of({ data: { code, data, message, request_id: 'request-1' } });
  const isKnownApp = (app?: Record<string, string>) =>
    app?.app_id === 'app-id' && app.secret === 'app-secret';

  return {
    get: (url: string, { headers, params }: TikTokRequest) => {
      if (answers.transport) return throwError(() => answers.transport);
      return url.endsWith('/open_api/v1.3/oauth2/advertiser/get/') &&
        isKnownApp(params) &&
        headers?.['Access-Token'] === 'ads-token'
        ? reply(0, 'OK', {
            list: [
              { advertiser_id: '71', advertiser_name: 'First' },
              { advertiser_id: '72', advertiser_name: 'Second' },
            ],
          })
        : reply(40105, 'Access token is incorrect');
    },
    post: (url: string, body: Record<string, string>) => {
      if (answers.transport) return throwError(() => answers.transport);
      return url.endsWith('/open_api/v1.3/oauth2/access_token/') &&
        isKnownApp(body) &&
        body.auth_code === 'good-code'
        ? reply(0, 'OK', answers.token ?? { access_token: 'ads-token' })
        : reply(40110, 'Auth code is expired');
    },
  } as unknown as HttpService;
}

function createService(
  config: Record<string, string> = CONFIG,
  tikTok = createTikTok(),
) {
  const logger = createMockLogger();
  const service = new TikTokAdsOAuthService(
    asConfigService({ get: (key: string) => config[key] }),
    tikTok,
    logger,
  );
  return { logger, service };
}

describe('TikTokAdsOAuthService', () => {
  it('sends the member to the Business portal with the ads callback', () => {
    const url = new URL(
      createService().service.generateAuthUrl('opaque-state'),
    );

    expect(url.origin + url.pathname).toBe(
      'https://business-api.tiktok.com/portal/auth',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      app_id: 'app-id',
      redirect_uri: 'https://app.example.com/oauth/tiktok-ads',
      state: 'opaque-state',
    });
  });

  it.each(['TIKTOK_ADS_APP_ID', 'TIKTOK_ADS_APP_SECRET'])(
    'is unavailable without %s',
    (missing) => {
      const { service } = createService({ ...CONFIG, [missing]: '' });

      expect(() => service.requireConfigured()).toThrow(
        ServiceUnavailableException,
      );
    },
  );

  it('redeems a code for a token', async () => {
    const { service } = createService();

    await expect(
      service.exchangeAuthCodeForAccessToken('good-code'),
    ).resolves.toBe('ads-token');
  });

  it('refuses a code TikTok rejects with an HTTP 200', async () => {
    const { service } = createService();

    await expect(
      service.exchangeAuthCodeForAccessToken('old-code'),
    ).rejects.toMatchObject({ code: 40110 });
  });

  it('does not accept an answer without a token', async () => {
    const { service } = createService(CONFIG, createTikTok({ token: {} }));

    await expect(
      service.exchangeAuthCodeForAccessToken('good-code'),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('lists every advertiser the member authorized', async () => {
    const { service } = createService();

    await expect(
      service.listAuthorizedAdvertiserIds('ads-token'),
    ).resolves.toEqual(['71', '72']);
  });

  it.each([
    [
      'the code exchange',
      (service: TikTokAdsOAuthService) =>
        service.exchangeAuthCodeForAccessToken('good-code'),
    ],
    [
      'the advertiser list',
      (service: TikTokAdsOAuthService) =>
        service.listAuthorizedAdvertiserIds('ads-token'),
    ],
  ])(
    'keeps the app secret out of the error and the log when %s fails',
    async (_label, call) => {
      const transport = new AxiosError('timeout', 'ECONNABORTED', {
        data: '{"secret":"app-secret"}',
        params: { secret: 'app-secret' },
      } as never);
      const { logger, service } = createService(
        CONFIG,
        createTikTok({ transport }),
      );

      const error = await call(service).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BadGatewayException);
      expect(JSON.stringify(error)).not.toContain('app-secret');
      const logged = JSON.stringify(vi.mocked(logger.error).mock.calls);
      expect(logged).toContain('ECONNABORTED');
      expect(logged).not.toContain('app-secret');
    },
  );
});
