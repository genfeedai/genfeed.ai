import { AdsPlatform, type ICredential } from '@genfeedai/contracts/interfaces';
import { describe, expect, it, vi } from 'vitest';
import {
  getOverviewPeriods,
  loadOverviewAccounts,
  loadOverviewAds,
  loadOverviewReports,
  pickOverviewCurrency,
  toDailySeries,
} from '@/features/ads/ads-overview.helpers';
import type { AdsOverviewAccount } from '@/features/ads/props/ads-overview.props';

const PERIODS = getOverviewPeriods('last_7d', Date.parse('2026-03-02T10:00Z'));

function entry(
  id: string,
  platform = AdsPlatform.META,
  currency = 'EUR',
): AdsOverviewAccount {
  return {
    account: { currency, id, name: id, platform, status: '1', timezone: 'UTC' },
    key: `${platform}:${id}`,
    scope: { adAccountId: id, credentialId: `login-${id}`, platform },
  };
}

const insights = (values: Record<string, number | string>) => ({
  clicks: 0,
  cpc: 0,
  cpm: 0,
  ctr: 0,
  dateStart: '2026-02-23',
  dateStop: '2026-02-23',
  impressions: 5000,
  platform: AdsPlatform.META,
  spend: 0,
  ...values,
});

describe('getOverviewPeriods', () => {
  it('compares full days with as many days right before, across a month', () => {
    expect(PERIODS).toEqual({
      current: { since: '2026-02-23', until: '2026-03-01' },
      previous: { since: '2026-02-16', until: '2026-02-22' },
    });
  });
});

describe('loadOverviewAccounts', () => {
  const login = (id: string, platform: string) =>
    ({ id, platform }) as ICredential;

  it('counts an account two logins share once and names a failed platform', async () => {
    const listAccounts = vi.fn(async (platform: AdsPlatform) => {
      if (platform === AdsPlatform.TIKTOK) throw new Error('refused');
      return [entry('act_1').account];
    });
    const found = await loadOverviewAccounts({ listAccounts }, [
      login('one', 'facebook'),
      login('two', 'facebook'),
      login('three', 'tiktok_ads'),
    ]);
    expect(found.accounts.map(({ key }) => key)).toEqual(['meta:act_1']);
    expect(found.accounts[0]?.scope.credentialId).toBe('one');
    expect(found.failedPlatforms).toEqual([AdsPlatform.TIKTOK]);
  });
});

describe('loadOverviewReports', () => {
  it('keeps what was read when another read fails, and never asks X by day', async () => {
    const listDailyResults = vi.fn().mockRejectedValue(new Error('refused'));
    const reports = await loadOverviewReports(
      { listDailyResults, listResults: vi.fn().mockResolvedValue([]) },
      [entry('a'), entry('b', AdsPlatform.X)],
      PERIODS,
    );
    expect(reports).toEqual([
      { current: [], daily: undefined, key: 'meta:a', previous: [] },
      { current: [], daily: undefined, key: 'x:b', previous: [] },
    ]);
    expect(
      listDailyResults.mock.calls.map(([scope]) => scope.platform),
    ).toEqual([AdsPlatform.META]);
  });
});

describe('pickOverviewCurrency', () => {
  const accounts = [
    entry('a', AdsPlatform.META, 'USD'),
    entry('b', AdsPlatform.META, 'EUR'),
    entry('c', AdsPlatform.META, 'EUR'),
  ];

  it('starts with the currency most accounts use', () => {
    expect(pickOverviewCurrency(accounts)).toEqual({
      currencies: ['EUR', 'USD'],
      currency: 'EUR',
    });
  });

  it('follows the choice, unless no account uses it', () => {
    expect(pickOverviewCurrency(accounts, 'USD').currency).toBe('USD');
    expect(pickOverviewCurrency(accounts, 'JPY').currency).toBe('EUR');
    expect(pickOverviewCurrency([]).currency).toBeUndefined();
  });
});

describe('toDailySeries', () => {
  it('adds up accounts of one platform and keeps days without ads', () => {
    const series = toDailySeries(
      [
        {
          daily: [insights({ spend: 5 }), insights({ spend: 1.5 })],
          platform: AdsPlatform.META,
        },
        {
          daily: [insights({ dateStart: '2026-02-24', spend: 3 })],
          platform: AdsPlatform.GOOGLE,
        },
      ],
      'spend',
      { since: '2026-02-23', until: '2026-02-25' },
    );
    expect(series).toEqual([
      { date: '2026-02-23T00:00:00', meta: 6.5 },
      { date: '2026-02-24T00:00:00', google: 3 },
      { date: '2026-02-25T00:00:00' },
    ]);
  });
});

describe('loadOverviewAds', () => {
  const results = (rates: [string, number, number?][]) =>
    rates.map(([entityId, ctr, impressions = 5000]) => ({
      entityId,
      insights: insights({ ctr, impressions }),
    }));
  const names = (ads: { row: { name: string } }[]) =>
    ads.map(({ row }) => row.name);

  it('ranks across accounts, leaves out ads barely seen, and shows no ad twice', async () => {
    const ads = await loadOverviewAds(
      {
        listAdsByIds: vi.fn().mockRejectedValue(new Error('refused')),
        listResults: vi.fn(async ({ adAccountId }) =>
          adAccountId === 'a'
            ? results([
                ['a1', 4],
                ['a2', 1],
                ['rare', 90, 999],
              ])
            : results([
                ['b1', 3],
                ['b2', 2],
              ]),
        ),
      },
      [entry('a'), entry('b')],
      PERIODS,
    );
    expect(names(ads.strongest)).toEqual(['a1', 'b1']);
    expect(names(ads.weakest)).toEqual(['a2', 'b2']);
  });

  it.each([
    [1, ['ad1'], []],
    [2, ['ad1'], ['ad2']],
    [5, ['ad1', 'ad2', 'ad3'], ['ad5', 'ad4']],
  ])(
    'never lists an ad twice when %i ads were seen enough',
    async (count, strongest, weakest) => {
      const ads = await loadOverviewAds(
        {
          listAdsByIds: vi.fn().mockResolvedValue([]),
          listResults: vi
            .fn()
            .mockResolvedValue(
              results(
                Array.from({ length: count }, (_, index) => [
                  `ad${index + 1}`,
                  10 - index,
                ]),
              ),
            ),
        },
        [entry('a')],
        PERIODS,
      );
      expect(names(ads.strongest)).toEqual(strongest);
      expect(names(ads.weakest)).toEqual(weakest);
    },
  );

  it('names an account whose ads could not be read', async () => {
    const ads = await loadOverviewAds(
      {
        listAdsByIds: vi.fn().mockResolvedValue([]),
        listResults: vi.fn(async ({ adAccountId }) => {
          if (adAccountId === 'a') throw new Error('refused');
          return results([['b1', 3]]);
        }),
      },
      [entry('a'), entry('b')],
      PERIODS,
    );
    expect(ads.failedKeys).toEqual(['meta:a']);
    expect(names(ads.strongest)).toEqual(['b1']);
    expect(ads.weakest).toEqual([]);
  });
});
