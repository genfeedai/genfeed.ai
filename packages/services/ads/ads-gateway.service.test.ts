import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it } from 'vitest';
import { AdsGatewayService } from './ads-gateway.service';

const account = {
  adAccountId: 'act_1',
  credentialId: 'credential-1',
  platform: AdsPlatform.META,
};

/** The gateway behind the real axios instance: answers with what it was sent. */
function gatewayApi() {
  const service = new AdsGatewayService('token');
  const { instance } = service as unknown as { instance: AxiosInstance };
  instance.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const url = new URL(instance.getUri(config));
    return {
      config,
      data: [
        {
          method: config.method,
          path: url.pathname.slice(url.pathname.indexOf('/ads/')),
          query: Object.fromEntries(url.searchParams),
        },
      ],
      headers: {},
      status: 200,
      statusText: 'OK',
    };
  };
  return service;
}

describe('AdsGatewayService client', () => {
  it('lists ad accounts for one login', async () => {
    await expect(
      gatewayApi().listAccounts(AdsPlatform.META, 'credential-1'),
    ).resolves.toEqual([
      {
        method: 'get',
        path: '/ads/meta/accounts',
        query: { credentialId: 'credential-1' },
      },
    ]);
  });

  it('asks for ad sets and ads by their parent', async () => {
    const service = gatewayApi();
    const scope = { adAccountId: 'act_1', credentialId: 'credential-1' };
    await expect(service.listAdSets(account, 'campaign-1')).resolves.toEqual([
      {
        method: 'get',
        path: '/ads/meta/adsets',
        query: { ...scope, campaignId: 'campaign-1' },
      },
    ]);
    await expect(service.listAds(account, 'adset-1')).resolves.toEqual([
      {
        method: 'get',
        path: '/ads/meta/ads',
        query: { ...scope, adSetId: 'adset-1' },
      },
    ]);
  });

  it('sends a custom range as plain dates and leaves out an absent parent', async () => {
    await expect(
      gatewayApi().listResults(account, {
        level: 'campaign',
        parentId: undefined,
        timeRange: { since: '2026-01-01', until: '2026-01-31' },
      }),
    ).resolves.toEqual([
      {
        method: 'get',
        path: '/ads/meta/results',
        query: {
          adAccountId: 'act_1',
          credentialId: 'credential-1',
          level: 'campaign',
          since: '2026-01-01',
          until: '2026-01-31',
        },
      },
    ]);
  });
});
