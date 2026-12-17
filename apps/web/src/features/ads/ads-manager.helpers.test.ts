import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import {
  buildAdsManagerQuery,
  canEditEndDate,
  canEditEntity,
  canPauseEntity,
  filterEntityRows,
  formatAdMoney,
  formatMetaConstant,
  getMetaManagerUrl,
  pickAdAccount,
  pickMetaLogin,
  reviewEntityDraft,
  sumResults,
  toEntityDraft,
  toEntityRows,
} from '@/features/ads/ads-manager.helpers';

type Logins = Parameters<typeof pickMetaLogin>[0];
type Accounts = Parameters<typeof pickAdAccount>[0];

const insights = (spend: number, impressions: number, clicks: number) => ({
  clicks,
  cpc: 0,
  cpm: 0,
  ctr: 0,
  dateStart: '2026-01-01',
  dateStop: '2026-01-31',
  impressions,
  platform: AdsPlatform.META,
  spend,
});

const row = (id: string, status: string) => ({ id, name: `Ad ${id}`, status });

describe('buildAdsManagerQuery', () => {
  it('drops everything that belonged to the previous ad account', () => {
    expect(
      buildAdsManagerQuery(
        'credential=c1&account=a1&campaign=x&adset=y&status=active&q=sun&selected=z&range=last_7d',
        'account',
        'a2',
      ),
    ).toBe('credential=c1&account=a2&range=last_7d');
  });

  it('climbs back to the campaign list when the campaign is cleared', () => {
    expect(
      buildAdsManagerQuery(
        'account=a1&campaign=x&adset=y',
        'campaign',
        undefined,
      ),
    ).toBe('account=a1');
  });

  it('keeps the place when only the dates change', () => {
    expect(buildAdsManagerQuery('campaign=x&q=sun', 'range', 'today')).toBe(
      'campaign=x&q=sun&range=today',
    );
  });
});

describe('default choices', () => {
  it('prefers a login that may read ads, unless another was chosen', () => {
    const logins = [
      { adsCapability: 'reconnect', id: 'old' },
      { adsCapability: 'ok', id: 'good' },
    ] as Logins;
    expect(pickMetaLogin(logins)?.id).toBe('good');
    expect(pickMetaLogin(logins, 'old')?.id).toBe('old');
    expect(pickMetaLogin(logins, 'gone')?.id).toBe('good');
  });

  it('prefers an ad account in good standing', () => {
    const accounts = [
      { id: 'closed', status: '101' },
      { id: 'open', status: '1' },
    ] as Accounts;
    expect(pickAdAccount(accounts)?.id).toBe('open');
    expect(pickAdAccount(accounts, 'closed')?.id).toBe('closed');
    expect(pickAdAccount([])).toBeUndefined();
  });
});

describe('rows', () => {
  it('puts running items first and joins results by id', () => {
    const rows = toEntityRows(
      [row('1', 'PAUSED'), row('2', 'ACTIVE'), row('3', 'ACTIVE')],
      [{ entityId: '3', insights: insights(5, 10, 1) }],
    );
    expect(rows.map(({ id }) => id)).toEqual(['2', '3', '1']);
    expect(rows.map((item) => item.insights?.spend)).toEqual([
      undefined,
      5,
      undefined,
    ]);
  });

  it('counts an item stopped by its parent as paused', () => {
    const rows = [
      row('1', 'CAMPAIGN_PAUSED'),
      row('2', 'ACTIVE'),
      row('3', 'WITH_ISSUES'),
    ];
    const ids = (status: string, search = '') =>
      filterEntityRows(rows, { search, status }).map(({ id }) => id);
    expect(ids('paused')).toEqual(['1']);
    expect(ids('active')).toEqual(['2']);
    expect(ids('all', ' AD 3 ')).toEqual(['3']);
  });
});

describe('sumResults', () => {
  it('derives rates from the sums instead of averaging them', () => {
    expect(
      sumResults([
        {
          ...row('1', 'ACTIVE'),
          insights: { ...insights(10, 100, 10), revenue: 60 },
        },
        { ...row('2', 'ACTIVE'), insights: insights(20, 900, 10) },
        row('3', 'PAUSED'),
      ]),
    ).toEqual({
      clicks: 20,
      conversions: undefined,
      ctr: 2,
      impressions: 1000,
      roas: 2,
      spend: 30,
    });
  });

  it('reports no rate when nothing was delivered', () => {
    expect(sumResults([row('1', 'ACTIVE')])).toMatchObject({
      ctr: undefined,
      roas: undefined,
      spend: 0,
    });
  });
});

describe('formatting', () => {
  it('uses the account currency and survives a missing one', () => {
    expect(formatAdMoney(1234.5, 'EUR', 'en')).toBe('€1,234.50');
    expect(formatAdMoney(1234, 'JPY', 'en')).toBe('¥1,234');
    expect(formatAdMoney(1234.5, '', 'en')).toBe('1,234.5');
  });

  it('turns Meta constants into words', () => {
    expect(formatMetaConstant('CAMPAIGN_PAUSED')).toBe('Campaign Paused');
    expect(formatMetaConstant('OUTCOME_SALES')).toBe('Sales');
  });

  it('opens the same item in Meta', () => {
    expect(getMetaManagerUrl('adset', 'act_12', '34')).toBe(
      'https://adsmanager.facebook.com/adsmanager/manage/adsets?act=12&selected_adset_ids=34',
    );
  });
});

describe('what can be changed', () => {
  it('pauses anything not paused itself, and leaves finished items alone', () => {
    const answers = (status: string) => [
      canEditEntity(row('1', status)),
      canPauseEntity(row('1', status)),
    ];
    expect(answers('ACTIVE')).toEqual([true, true]);
    expect(answers('CAMPAIGN_PAUSED')).toEqual([true, true]);
    expect(answers('PAUSED')).toEqual([true, false]);
    expect(answers('ARCHIVED')).toEqual([false, false]);
    expect(answers('DELETED')).toEqual([false, false]);
  });

  it('offers an end date only on ad sets in a known time zone', () => {
    expect(canEditEndDate('adset', 'Europe/Paris')).toBe(true);
    expect(canEditEndDate('adset', '')).toBe(false);
    expect(canEditEndDate('campaign', 'Europe/Paris')).toBe(false);
  });
});

describe('reviewEntityDraft', () => {
  const timezone = 'Europe/Paris';
  const adSet = {
    ...row('s1', 'ACTIVE'),
    endDate: '2099-01-10T11:00:42Z',
    lifetimeBudget: 100,
  };
  const review = (changes: Partial<ReturnType<typeof toEntityDraft>>) =>
    reviewEntityDraft(
      adSet,
      { ...toEntityDraft(adSet, timezone), ...changes },
      timezone,
    );

  it('sends nothing for an untouched form', () => {
    expect(toEntityDraft(adSet, timezone)).toEqual({
      budget: '100',
      endTime: '2099-01-10T12:00',
      name: 'Ad s1',
    });
    expect(review({})).toEqual({ changes: {}, errors: {} });
  });

  it('sends only what changed, on the budget the item has', () => {
    expect(review({ budget: '120.5' }).changes).toEqual({
      lifetimeBudget: 120.5,
    });
    expect(review({ name: '  Parents  ' }).changes).toEqual({
      name: 'Parents',
    });
    const { endTime } = review({ endTime: '2099-01-11T09:00' }).changes;
    expect(new Date(endTime ?? '').toISOString()).toBe(
      '2099-01-11T08:00:00.000Z',
    );
  });

  it('names each field that cannot be sent', () => {
    expect(review({ budget: '0', endTime: '', name: ' ' })).toEqual({
      changes: {},
      errors: { budget: 'budget', endTime: 'endMissing', name: 'name' },
    });
    expect(review({ budget: '' }).errors).toEqual({ budget: 'budget' });
    expect(review({ endTime: '2020-01-01T09:00' }).errors).toEqual({
      endTime: 'endPast',
    });
  });

  it('never adds a budget to an item that has none', () => {
    const ad = row('a1', 'ACTIVE');
    expect(
      reviewEntityDraft(ad, { budget: '50', endTime: '', name: 'Ad a1' }, ''),
    ).toEqual({ changes: {}, errors: {} });
  });
});
