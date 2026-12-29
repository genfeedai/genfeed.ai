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
          ...(config.data ? { body: JSON.parse(config.data) } : {}),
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

  it('asks for named ads in one request', async () => {
    await expect(
      gatewayApi().listAdsByIds(account, ['1', '2']),
    ).resolves.toEqual([
      {
        method: 'get',
        path: '/ads/meta/ads',
        query: {
          adAccountId: 'act_1',
          adIds: '1,2',
          credentialId: 'credential-1',
        },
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

  it('changes one item on its own level, naming the account it belongs to', async () => {
    const service = gatewayApi();
    const scope = { adAccountId: 'act_1', credentialId: 'credential-1' };
    await expect(
      service.updateCampaign(account, 'c1', { dailyBudget: 40 }),
    ).resolves.toEqual([
      {
        body: { ...scope, dailyBudget: 40 },
        method: 'put',
        path: '/ads/meta/campaigns/c1',
        query: {},
      },
    ]);
    await expect(
      service.updateAdSet(account, 's1', { endTime: '2027-01-01T00:00:00Z' }),
    ).resolves.toEqual([
      {
        body: { ...scope, endTime: '2027-01-01T00:00:00Z' },
        method: 'put',
        path: '/ads/meta/adsets/s1',
        query: {},
      },
    ]);
    await expect(
      service.updateAd(account, 'a1', { status: 'PAUSED' }),
    ).resolves.toEqual([
      {
        body: { ...scope, status: 'PAUSED' },
        method: 'put',
        path: '/ads/meta/ads/a1',
        query: {},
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

  it('asks for the daily results of the whole account', async () => {
    await expect(
      gatewayApi().listDailyResults(account, {
        timeRange: { since: '2026-01-01', until: '2026-01-07' },
      }),
    ).resolves.toEqual([
      {
        method: 'get',
        path: '/ads/meta/daily',
        query: {
          adAccountId: 'act_1',
          credentialId: 'credential-1',
          since: '2026-01-01',
          until: '2026-01-07',
        },
      },
    ]);
  });

  it('forwards loginCustomerId on Google Ads reads and writes', async () => {
    const service = gatewayApi();
    const googleAccount = {
      adAccountId: '3333333333',
      credentialId: 'cred-google',
      loginCustomerId: '2222222222',
      platform: AdsPlatform.GOOGLE,
    };
    await expect(service.listCampaigns(googleAccount)).resolves.toEqual([
      {
        method: 'get',
        path: '/ads/google/campaigns',
        query: {
          adAccountId: '3333333333',
          credentialId: 'cred-google',
          loginCustomerId: '2222222222',
        },
      },
    ]);
    await expect(
      service.updateCampaign(googleAccount, '99', { status: 'PAUSED' }),
    ).resolves.toEqual([
      {
        body: {
          adAccountId: '3333333333',
          credentialId: 'cred-google',
          loginCustomerId: '2222222222',
          status: 'PAUSED',
        },
        method: 'put',
        path: '/ads/google/campaigns/99',
        query: {},
      },
    ]);
  });
});
