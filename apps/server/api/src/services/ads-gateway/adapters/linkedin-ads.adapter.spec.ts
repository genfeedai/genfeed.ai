import { LinkedInAdsAdapter } from '@api/services/ads-gateway/adapters/linkedin-ads.adapter';
import type {
  LinkedInAdsCampaign,
  LinkedInAdsCampaignGroup,
  LinkedInAdsCreative,
  LinkedInAdsReportQuery,
  LinkedInAdsReportRow,
} from '@api/services/integrations/linkedin-ads/interfaces/linkedin-ads.interface';
import type { LinkedInAdsService } from '@api/services/integrations/linkedin-ads/services/linkedin-ads.service';
import {
  type AdsAdapterContext,
  AdsPlatform,
} from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';

interface FakeAccount {
  campaigns: LinkedInAdsCampaign[];
  creatives: LinkedInAdsCreative[];
  groups: LinkedInAdsCampaignGroup[];
  isPreviewRefused?: boolean;
  rows: Partial<
    Record<LinkedInAdsReportQuery['pivot'], LinkedInAdsReportRow[]>
  >;
}

const ctx: AdsAdapterContext = {
  accessToken: 'token-a',
  adAccountId: '7',
  credentialId: 'credential-a',
  organizationId: 'org-a',
};

const row = (
  entityId: string,
  values: Partial<LinkedInAdsReportRow> = {},
): LinkedInAdsReportRow => ({
  clicks: 0,
  entityId,
  impressions: 0,
  spend: 0,
  ...values,
});

/** A LinkedIn where each token only opens its own ad account. */
function createAdapter(account: Partial<FakeAccount> = {}) {
  const data: FakeAccount = {
    campaigns: [],
    creatives: [],
    groups: [],
    rows: {},
    ...account,
  };
  const reports: LinkedInAdsReportQuery[] = [];
  const open = (token: string, accountId: string): FakeAccount => {
    if (token !== ctx.accessToken || accountId !== ctx.adAccountId) {
      throw new Error('forbidden');
    }
    return data;
  };
  const service = {
    getAdAccounts: async () => [
      { currency: 'EUR', id: '7', name: 'Main', status: 'ACTIVE' },
    ],
    getCreative: async (token: string, accountId: string, id: string) => {
      const { creatives, isPreviewRefused } = open(token, accountId);
      const creative = creatives.find((item) => item.id === id);
      if (isPreviewRefused || !creative) {
        throw new Error('refused');
      }
      return {
        ...creative,
        preview: {
          body: `Body ${id}`,
          headline: `Headline ${id}`,
          imageUrl: `https://example.com/${id}.png`,
          landingPage: 'https://example.com',
        },
      };
    },
    getReport: async (token: string, query: LinkedInAdsReportQuery) => {
      reports.push(query);
      return open(token, query.accountId).rows[query.pivot] ?? [];
    },
    listCampaignGroups: async (token: string, accountId: string) =>
      open(token, accountId).groups,
    listCampaigns: async (token: string, accountId: string, groupId: string) =>
      open(token, accountId).campaigns.filter(
        (campaign) => campaign.campaignGroupId === groupId,
      ),
    listCreatives: async (
      token: string,
      accountId: string,
      campaignId?: string,
    ) =>
      open(token, accountId).creatives.filter(
        (creative) => !campaignId || creative.campaignId === campaignId,
      ),
  } as unknown as LinkedInAdsService;

  return {
    adapter: new LinkedInAdsAdapter(service, createMockLogger()),
    reports,
  };
}

const creatives: LinkedInAdsCreative[] = [
  { campaignId: '11', id: '101', status: 'PAUSED' },
  { campaignId: '11', id: '102', name: 'Named ad', status: 'ACTIVE' },
  { campaignId: '12', id: '103', status: 'DRAFT' },
];

describe('LinkedInAdsAdapter', () => {
  it('reports accounts on UTC, the clock LinkedIn budgets run on', async () => {
    const { adapter } = createAdapter();

    await expect(adapter.getAdAccounts(ctx)).resolves.toEqual([
      {
        currency: 'EUR',
        id: '7',
        name: 'Main',
        platform: AdsPlatform.LINKEDIN,
        status: 'ACTIVE',
        timezone: 'UTC',
      },
    ]);
  });

  it('lists campaign groups as campaigns and campaigns as ad sets', async () => {
    const { adapter } = createAdapter({
      campaigns: [
        {
          campaignGroupId: '1',
          dailyBudget: 25,
          id: '11',
          name: 'Engineers',
          optimizationTarget: 'MAX_LEAD',
          status: 'PAUSED',
        },
        { campaignGroupId: '2', id: '12', name: 'Other', status: 'ACTIVE' },
      ],
      groups: [
        {
          endDate: '2026-12-01T00:00:00.000Z',
          id: '1',
          name: 'Launch',
          status: 'PAUSED',
          totalBudget: 1500,
        },
      ],
    });

    const campaigns = await adapter.listCampaigns(ctx);
    const adSets = await adapter.listAdSets(ctx, '1');

    expect(campaigns).toEqual([
      {
        dailyBudget: undefined,
        endDate: '2026-12-01T00:00:00.000Z',
        id: '1',
        lifetimeBudget: 1500,
        name: 'Launch',
        objective: '',
        platform: AdsPlatform.LINKEDIN,
        startDate: undefined,
        status: 'PAUSED',
      },
    ]);
    expect(adSets).toHaveLength(1);
    expect(adSets[0]).toMatchObject({
      campaignId: '1',
      dailyBudget: 25,
      id: '11',
      optimizationGoal: 'MAX_LEAD',
    });
  });

  it('lists creatives as ads with what they show', async () => {
    const { adapter } = createAdapter({ creatives });

    const ads = await adapter.listAds(ctx, '11');

    expect(ads.map(({ name }) => name)).toEqual(['Headline 101', 'Named ad']);
    expect(ads[0]).toEqual({
      adSetId: '11',
      creative: {
        body: 'Body 101',
        imageUrl: 'https://example.com/101.png',
        linkUrl: 'https://example.com',
        title: 'Headline 101',
      },
      id: '101',
      name: 'Headline 101',
      platform: AdsPlatform.LINKEDIN,
      status: 'PAUSED',
    });
    await expect(adapter.listAds(ctx)).resolves.toHaveLength(3);
  });

  it('still lists ads when LinkedIn refuses the previews', async () => {
    const { adapter } = createAdapter({ creatives, isPreviewRefused: true });

    const ads = await adapter.listAds(ctx, '11');

    expect(ads.map(({ id, name }) => [id, name])).toEqual([
      ['101', '101'],
      ['102', 'Named ad'],
    ]);
    expect(ads[0]?.creative).toBeUndefined();
  });

  it.each([
    ['campaign', undefined, { pivot: 'CAMPAIGN_GROUP' }],
    ['adset', '1', { campaignGroupId: '1', pivot: 'CAMPAIGN' }],
    ['ad', '11', { campaignId: '11', pivot: 'CREATIVE' }],
  ] as const)(
    'reads %s results in one report and drops idle rows',
    async (level, parentId, scope) => {
      const { adapter, reports } = createAdapter({
        rows: {
          [scope.pivot]: [
            row('1', {
              clicks: 10,
              conversions: 2,
              conversionValue: 100,
              impressions: 1000,
              spend: 50,
            }),
            row('2'),
          ],
        },
      });

      const results = await adapter.listEntityResults(ctx, {
        level,
        parentId,
        timeRange: { since: '2026-11-01', until: '2026-11-30' },
      });

      expect(results).toEqual([
        {
          entityId: '1',
          insights: {
            clicks: 10,
            conversions: 2,
            cpa: 25,
            cpc: 5,
            cpm: 50,
            ctr: 1,
            dateStart: '2026-11-01',
            dateStop: '2026-11-30',
            impressions: 1000,
            platform: AdsPlatform.LINKEDIN,
            revenue: 100,
            roas: 2,
            spend: 50,
          },
        },
      ]);
      expect(reports).toEqual([
        {
          accountId: '7',
          endDate: '2026-11-30',
          startDate: '2026-11-01',
          ...scope,
        },
      ]);
    },
  );

  it('returns zeros, not an error, for an entity without activity', async () => {
    const { adapter } = createAdapter();

    const insights = await adapter.getAdInsights(ctx, '101');

    expect(insights).toMatchObject({ clicks: 0, impressions: 0, spend: 0 });
    expect(insights.conversions).toBeUndefined();
  });

  it('ranks ads by the chosen metric and names them', async () => {
    const { adapter } = createAdapter({
      creatives,
      rows: {
        CREATIVE: [
          row('101', { impressions: 100, spend: 5 }),
          row('102', { impressions: 100, spend: 9 }),
          row('103', { impressions: 100, spend: 1 }),
        ],
      },
    });

    const top = await adapter.getTopPerformers(ctx, {
      limit: 2,
      metric: 'spend',
    });

    expect(top.map(({ name, value }) => [name, value])).toEqual([
      ['Named ad', 9],
      ['Headline 101', 5],
    ]);
  });

  it("does not read another organization's ad account", async () => {
    const { adapter } = createAdapter({ creatives });
    const other = { ...ctx, accessToken: 'token-b', organizationId: 'org-b' };

    await expect(adapter.listAds(other)).rejects.toThrow('forbidden');
    await expect(
      adapter.listEntityResults(other, { level: 'campaign' }),
    ).rejects.toThrow('forbidden');
  });

  it('shows only the ads named by id', async () => {
    const { adapter } = createAdapter({ creatives });

    const ads = await adapter.listAdsByIds(ctx, ['103', '101', '999']);

    expect(ads.map(({ id, creative }) => [id, creative?.title])).toEqual([
      ['103', 'Headline 103'],
      ['101', 'Headline 101'],
    ]);
  });

  it('reports the account by day, in order, without idle days', async () => {
    const { adapter, reports } = createAdapter({
      rows: {
        ACCOUNT: [
          row('7', { date: '2026-11-03', impressions: 300, spend: 6 }),
          row('7', { date: '2026-11-02' }),
          row('7', { clicks: 2, date: '2026-11-01', impressions: 100 }),
        ],
      },
    });

    const days = await adapter.listDailyResults(ctx, {
      timeRange: { since: '2026-11-01', until: '2026-11-30' },
    });

    expect(
      days.map(({ dateStart, dateStop, impressions, spend }) => [
        dateStart,
        dateStop,
        impressions,
        spend,
      ]),
    ).toEqual([
      ['2026-11-01', '2026-11-01', 100, 0],
      ['2026-11-03', '2026-11-03', 300, 6],
    ]);
    expect(reports).toHaveLength(1);
  });
});
