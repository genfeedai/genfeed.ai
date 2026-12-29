import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import {
  buildAdsManagerQuery,
  canEditAdsLogin,
  canEditEndDate,
  canEditEntity,
  canEditLevel,
  canPauseEntity,
  filterEntityRows,
  formatAdMoney,
  formatMetaConstant,
  getAdsConnections,
  getAdsManagerUrl,
  getCredentialAdsPlatform,
  getReviewedValues,
  pickAdAccount,
  pickAdAccountToCreateIn,
  pickAdsLogin,
  rankAdResults,
  rebaseEntityDraft,
  reviewEntityDraft,
  sumResults,
  toEntityDraft,
  toEntityRows,
} from '@/features/ads/ads-manager.helpers';
import type { AdsEntityRow } from '@/features/ads/props/ads-manager.props';

type Logins = Parameters<typeof pickAdsLogin>[0];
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

const row = (id: string, status: string): AdsEntityRow => ({
  id,
  name: `Ad ${id}`,
  status,
});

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

  it.each(['range', 'sort'] as const)(
    'returns to the first page when the %s changes',
    (key) => {
      expect(buildAdsManagerQuery('account=a1&page=3', key, 'x')).toBe(
        `account=a1&${key}=x`,
      );
    },
  );

  it('keeps the place when only the dates change', () => {
    expect(buildAdsManagerQuery('campaign=x&q=sun', 'range', 'today')).toBe(
      'campaign=x&q=sun&range=today',
    );
  });
});

describe('default choices', () => {
  it('maps each supported ad connection to its gateway platform', () => {
    const credentials = [
      { id: 'fb', isConnected: true, isDeleted: false, platform: 'facebook' },
      { id: 'g', isConnected: true, isDeleted: false, platform: 'google_ads' },
      { id: 't', isConnected: true, isDeleted: false, platform: 'tiktok_ads' },
      { id: 'x', isConnected: true, isDeleted: false, platform: 'x_ads' },
      {
        id: 'li',
        isConnected: true,
        isDeleted: false,
        platform: 'linkedin_ads',
      },
      { id: 'ig', isConnected: true, isDeleted: false, platform: 'instagram' },
      { id: 'gone', isConnected: true, isDeleted: true, platform: 'x_ads' },
    ] as Logins;

    const logins = getAdsConnections(credentials);
    expect(logins.map((item) => item.id)).toEqual(['fb', 'g', 't', 'x', 'li']);
    expect(logins.map((item) => getCredentialAdsPlatform(item))).toEqual([
      AdsPlatform.META,
      AdsPlatform.GOOGLE,
      AdsPlatform.TIKTOK,
      AdsPlatform.X,
      AdsPlatform.LINKEDIN,
    ]);
  });

  it('prefers a login that may read ads, unless another was chosen', () => {
    const logins = [
      { adsCapability: 'reconnect', id: 'old' },
      { adsCapability: 'ok', id: 'good' },
    ] as Logins;
    expect(pickAdsLogin(logins)?.id).toBe('good');
    expect(pickAdsLogin(logins, 'old')?.id).toBe('old');
    expect(pickAdsLogin(logins, 'gone')?.id).toBe('good');
  });

  it('prefers an active ad account across Meta, Google, TikTok, X and LinkedIn', () => {
    const accounts = [
      { id: 'closed', status: '101' },
      { id: 'open', status: '1' },
    ] as Accounts;
    expect(pickAdAccount(accounts)?.id).toBe('open');
    expect(pickAdAccount(accounts, 'closed')?.id).toBe('closed');
    expect(
      pickAdAccount([
        { id: 'off', status: 'DISABLED' },
        { id: 'tt', status: 'STATUS_ENABLE' },
      ] as Accounts)?.id,
    ).toBe('tt');
    expect(pickAdAccount([])).toBeUndefined();
  });

  it('picks an account to create in only when there is no choice to make', () => {
    const accounts = [
      { id: 'closed', status: '101' },
      { id: 'open', status: '1' },
    ] as Accounts;
    const several = [...accounts, { id: 'other', status: '1' }] as Accounts;
    expect(pickAdAccountToCreateIn(accounts)?.id).toBe('open');
    expect(pickAdAccountToCreateIn(accounts.slice(0, 1))?.id).toBe('closed');
    expect(pickAdAccountToCreateIn(several)).toBeUndefined();
    expect(pickAdAccountToCreateIn(several, 'other')?.id).toBe('other');
    expect(pickAdAccountToCreateIn(accounts, 'gone')).toBeUndefined();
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

  it('counts provider active and paused statuses across platforms', () => {
    const rows = [
      row('1', 'CAMPAIGN_PAUSED'),
      row('2', 'ACTIVE'),
      row('3', 'WITH_ISSUES'),
      row('4', 'ENABLED'),
      row('5', 'ENABLE'),
      row('6', 'DISABLE'),
    ];
    const ids = (status: string, search = '') =>
      filterEntityRows(rows, { search, status }).map(({ id }) => id);
    expect(ids('paused')).toEqual(['1', '6']);
    expect(ids('active')).toEqual(['2', '4', '5']);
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

  it('opens the same item in each ad platform manager', () => {
    expect(getAdsManagerUrl(AdsPlatform.META, 'adset', 'act_12', '34')).toBe(
      'https://adsmanager.facebook.com/adsmanager/manage/adsets?act=12&selected_adset_ids=34',
    );
    expect(getAdsManagerUrl(AdsPlatform.GOOGLE, 'campaign', '123', '9')).toBe(
      'https://ads.google.com/',
    );
    expect(getAdsManagerUrl(AdsPlatform.TIKTOK, 'campaign', '456', '9')).toBe(
      'https://ads.tiktok.com/i18n/manage/campaign?aadvid=456',
    );
    expect(getAdsManagerUrl(AdsPlatform.X, 'campaign', '789', '9')).toBe(
      'https://ads.x.com/campaigns/789',
    );
    expect(getAdsManagerUrl(AdsPlatform.LINKEDIN, 'campaign', '555', '9')).toBe(
      'https://www.linkedin.com/campaignmanager/accounts/555/campaigns',
    );
  });
});

describe('what can be changed', () => {
  it('pauses anything not paused itself or a draft, and leaves finished items alone', () => {
    const answers = (status: string) => [
      canEditEntity(row('1', status)),
      canPauseEntity(row('1', status)),
    ];
    expect(answers('ACTIVE')).toEqual([true, true]);
    expect(answers('ENABLED')).toEqual([true, true]);
    expect(answers('ENABLE')).toEqual([true, true]);
    expect(answers('CAMPAIGN_PAUSED')).toEqual([true, true]);
    expect(answers('PAUSED')).toEqual([true, false]);
    expect(answers('DISABLE')).toEqual([true, false]);
    expect(answers('DRAFT')).toEqual([true, false]);
    expect(answers('ARCHIVED')).toEqual([false, false]);
    expect(answers('DELETED')).toEqual([false, false]);
    expect(answers('REMOVED')).toEqual([false, false]);
    expect(answers('CANCELED')).toEqual([false, false]);
    expect(answers('COMPLETED')).toEqual([false, false]);
  });

  it('edits all levels on Meta and campaigns only on Google, TikTok, X and LinkedIn', () => {
    expect(canEditLevel(AdsPlatform.META, 'adset')).toBe(true);
    expect(canEditLevel(AdsPlatform.META, 'ad')).toBe(true);
    for (const platform of [
      AdsPlatform.GOOGLE,
      AdsPlatform.TIKTOK,
      AdsPlatform.X,
      AdsPlatform.LINKEDIN,
    ]) {
      expect(canEditLevel(platform, 'campaign')).toBe(true);
      expect(canEditLevel(platform, 'adset')).toBe(false);
      expect(canEditLevel(platform, 'ad')).toBe(false);
    }
    expect(
      canEditAdsLogin(
        { adsEditCapability: 'reconnect' } as Logins[number],
        AdsPlatform.META,
      ),
    ).toBe(false);
    expect(canEditAdsLogin({} as Logins[number], AdsPlatform.GOOGLE)).toBe(
      true,
    );
  });

  it('offers an end date only on Meta ad sets in a known time zone', () => {
    expect(canEditEndDate('adset', 'Europe/Paris', AdsPlatform.META)).toBe(
      true,
    );
    expect(canEditEndDate('adset', '', AdsPlatform.META)).toBe(false);
    expect(canEditEndDate('campaign', 'Europe/Paris', AdsPlatform.META)).toBe(
      false,
    );
    expect(canEditEndDate('adset', 'Europe/Paris', AdsPlatform.GOOGLE)).toBe(
      false,
    );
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

describe('a draft of an item that changed meanwhile', () => {
  const timezone = 'Europe/Paris';
  const opened = { ...row('s1', 'ACTIVE'), lifetimeBudget: 100 };

  it('names the shown value of each changed field, and null where none was set', () => {
    expect(
      getReviewedValues(opened, {
        endTime: '2099-01-11T08:00:00Z',
        lifetimeBudget: 120,
      }),
    ).toEqual({ endTime: null, lifetimeBudget: 100 });
    expect(getReviewedValues(opened, { name: 'Parents' })).toEqual({
      name: 'Ad s1',
    });
  });

  it('keeps what was typed and takes the newer value everywhere else', () => {
    const newer = {
      ...opened,
      endDate: '2099-01-10T11:00:00Z',
      lifetimeBudget: 150,
      name: 'Renamed',
    };
    const draft = { ...toEntityDraft(opened, timezone), budget: '120' };
    const rebased = rebaseEntityDraft(draft, opened, newer, timezone);
    expect(rebased).toEqual({
      budget: '120',
      endTime: '2099-01-10T12:00',
      name: 'Renamed',
    });
    expect(reviewEntityDraft(newer, rebased, timezone).changes).toEqual({
      lifetimeBudget: 120,
    });
  });
});

describe('rankAdResults', () => {
  const ranked = (sort: Parameters<typeof rankAdResults>[1]) =>
    rankAdResults(
      [
        { entityId: 'few views', insights: { ...insights(9, 10, 5), ctr: 50 } },
        { entityId: 'fair', insights: { ...insights(1, 2000, 20), ctr: 1 } },
        {
          entityId: 'good',
          insights: { ...insights(2, 1000, 30), ctr: 3, roas: 0 },
        },
      ],
      sort,
    ).map(({ entityId }) => entityId);

  it('does not let a click rate on a handful of views win', () => {
    expect(ranked('ctr')).toEqual(['good', 'fair', 'few views']);
  });

  it('ranks a reported zero above a missing result, then by spend', () => {
    expect(ranked('roas')).toEqual(['good', 'few views', 'fair']);
  });
});
