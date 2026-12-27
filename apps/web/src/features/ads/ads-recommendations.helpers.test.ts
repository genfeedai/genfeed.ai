import {
  AdsPlatform,
  type UnifiedAd,
  type UnifiedAdSet,
  type UnifiedCampaign,
  type UnifiedInsights,
} from '@genfeedai/contracts/interfaces';
import { describe, expect, it, vi } from 'vitest';
import {
  getAdsRecommendations,
  loadAdsRecommendations,
} from '@/features/ads/ads-recommendations.helpers';

const platform = AdsPlatform.META;

const results = (entityId: string, values: Partial<UnifiedInsights>) => ({
  entityId,
  insights: {
    clicks: 200,
    cpc: 0,
    cpm: 0,
    ctr: 2,
    dateStart: '2026-01-01',
    dateStop: '2026-01-07',
    impressions: 10_000,
    platform,
    spend: 100,
    ...values,
  },
});
const campaign = (values: Partial<UnifiedCampaign> = {}): UnifiedCampaign => ({
  id: 'c1',
  name: 'Summer',
  objective: 'OUTCOME_SALES',
  platform,
  status: 'ACTIVE',
  ...values,
});
const adSet = (values: Partial<UnifiedAdSet> = {}): UnifiedAdSet => ({
  campaignId: 'c1',
  id: 's1',
  name: 'Parents',
  platform,
  status: 'ACTIVE',
  ...values,
});
const ad = (values: Partial<UnifiedAd> = {}): UnifiedAd => ({
  adSetId: 's1',
  id: 'a1',
  name: 'Beach',
  platform,
  status: 'ACTIVE',
  ...values,
});

const advise = (source: Partial<Parameters<typeof getAdsRecommendations>[0]>) =>
  getAdsRecommendations({
    ads: [ad()],
    adResults: [],
    adSetResults: [],
    adSets: [adSet()],
    campaignResults: [],
    campaigns: [campaign()],
    ...source,
  });

describe('pause advice', () => {
  const losing = results('a1', { roas: 0.6 });

  it('names a running ad that earned less than it cost', () => {
    expect(advise({ adResults: [losing] })).toMatchObject([
      { kind: 'pause', level: 'ad', parentName: 'Parents', row: { id: 'a1' } },
    ]);
  });

  it.each([
    ['the ad is paused', { ads: [ad({ status: 'PAUSED' })] }],
    ['its ad set is paused', { adSets: [adSet({ status: 'PAUSED' })] }],
    ['its campaign is paused', { campaigns: [campaign({ status: 'PAUSED' })] }],
    [
      'its ad set has ended',
      { adSets: [adSet({ endDate: '2020-01-01T00:00:00Z' })] },
    ],
    [
      'too few people saw it',
      { adResults: [results('a1', { impressions: 999, roas: 0.1 })] },
    ],
    ['it broke even', { adResults: [results('a1', { roas: 1 })] }],
  ])('says nothing when %s', (_name, source) => {
    expect(advise({ adResults: [losing], ...source })).toEqual([]);
  });

  it('names an ad with less than half the click rate of the account', () => {
    const normal = results('a2', { clicks: 400, ctr: 4 });
    const weak = results('a1', { clicks: 100, ctr: 1 });
    expect(advise({ adResults: [normal, weak] })).toMatchObject([
      { accountCtr: 2.5, kind: 'pause', row: { id: 'a1' } },
    ]);
    // Few clicks are fine for an ad that sells or converts.
    for (const values of [{ roas: 3 }, { conversions: 4 }])
      expect(
        advise({
          adResults: [
            normal,
            results('a1', { clicks: 100, ctr: 1, ...values }),
          ],
        }),
      ).toEqual([]);
  });
});

describe('budget advice', () => {
  const withBudget = (dailyBudget: number, values: Partial<UnifiedInsights>) =>
    advise({
      adSetResults: [results('s1', values)],
      adSets: [adSet({ dailyBudget })],
    });

  it('raises a fully used budget that earns well by a fifth', () => {
    expect(withBudget(15, { roas: 3, spend: 105 })).toMatchObject([
      { from: 15, kind: 'raise', level: 'adset', parentName: 'Summer', to: 18 },
    ]);
  });

  it('lowers a budget that earns less than it costs by a fifth', () => {
    expect(withBudget(5.25, { roas: 0.5, spend: 36.75 })).toMatchObject([
      { from: 5.25, kind: 'lower', to: 4.2 },
    ]);
  });

  it('says nothing after the budget changed, until its own results are in', () => {
    // €15 was spent a day; the budget is already €18, or already €12.
    expect(withBudget(18, { roas: 3, spend: 105 })).toEqual([]);
    expect(withBudget(12, { roas: 0.5, spend: 105 })).toEqual([]);
  });

  it('says nothing without a reported return, or with an average one', () => {
    expect(withBudget(15, { spend: 105 })).toEqual([]);
    expect(withBudget(15, { roas: 1.5, spend: 105 })).toEqual([]);
  });

  it('changes the campaign when that holds the budget', () => {
    expect(
      advise({
        campaignResults: [results('c1', { roas: 2, spend: 700 })],
        campaigns: [campaign({ dailyBudget: 100 })],
      }),
    ).toMatchObject([{ from: 100, kind: 'raise', level: 'campaign', to: 120 }]);
  });

  it('leaves lifetime budgets alone', () => {
    expect(
      advise({
        adSetResults: [results('s1', { roas: 3, spend: 105 })],
        adSets: [adSet({ lifetimeBudget: 105 })],
      }),
    ).toEqual([]);
  });
});

it('reads only the ads it may advise on, 50 at a time', async () => {
  const adResults = Array.from({ length: 60 }, (_, index) =>
    results(`a${index}`, { roas: index < 55 ? 0.5 : 2 }),
  );
  const gateway = {
    listAdSets: vi.fn().mockResolvedValue([adSet()]),
    listAdsByIds: vi.fn(async (_scope: unknown, ids: string[]) =>
      ids.map((id) => ad({ id })),
    ),
    listCampaigns: vi.fn().mockResolvedValue([campaign()]),
    listResults: vi.fn(async (_scope: unknown, { level }: { level: string }) =>
      level === 'ad' ? adResults : [],
    ),
  };
  const advice = await loadAdsRecommendations(gateway, {
    adAccountId: 'act_1',
    credentialId: 'login',
    platform,
  });
  expect(advice).toHaveLength(55);
  expect(gateway.listAdsByIds.mock.calls.map(([, ids]) => ids.length)).toEqual([
    50, 5,
  ]);
});
