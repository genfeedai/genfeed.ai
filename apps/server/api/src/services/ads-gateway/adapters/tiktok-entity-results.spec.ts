import { TikTokAdsAdapter } from '@api/services/ads-gateway/adapters/tiktok-ads.adapter';
import { TikTokAdsService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads.service';
import type { TikTokAdsOAuthService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads-oauth.service';
import { axiosResponse } from '@api-test/helpers/axios-response';
import type {
  AdsAdapterContext,
  AdsEntityResultsParams,
} from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Query = Record<string, string | number | undefined>;
type ReportFilter = { field_name: string; filter_value: string };
type Day = {
  ad_id: string;
  adgroup_id: string;
  campaign_id: string;
  clicks: number;
  conversion: number;
  advertiser_id?: string;
  date: string;
  impressions: number;
  spend: number;
};

const METRICS = ['clicks', 'conversion', 'impressions', 'spend'] as const;

const ENTITY_IDS: Record<
  string,
  'ad_id' | 'adgroup_id' | 'advertiser_id' | 'campaign_id'
> = {
  AUCTION_AD: 'ad_id',
  AUCTION_ADGROUP: 'adgroup_id',
  AUCTION_ADVERTISER: 'advertiser_id',
  AUCTION_CAMPAIGN: 'campaign_id',
  ad_ids: 'ad_id',
  adgroup_ids: 'adgroup_id',
  campaign_ids: 'campaign_id',
};

/** Adds the stored days up per entity and returns one page, as TikTok does. */
function runReport(days: Day[], params: Query) {
  const entity = ENTITY_IDS[String(params.data_level)];
  const filters = JSON.parse(
    String(params.filtering ?? '[]'),
  ) as ReportFilter[];
  const isDaily = (JSON.parse(String(params.dimensions)) as string[]).includes(
    'stat_time_day',
  );
  if (
    isDaily &&
    Date.parse(String(params.end_date)) -
      Date.parse(String(params.start_date)) >=
      30 * 24 * 60 * 60 * 1000
  ) {
    throw new Error('TikTok accepts at most 30 days');
  }
  const totals = new Map<string, Day>();

  for (const day of days) {
    const isWanted =
      day.date >= String(params.start_date) &&
      day.date <= String(params.end_date) &&
      filters.every((filter) =>
        (JSON.parse(filter.filter_value) as string[]).includes(
          String(day[ENTITY_IDS[filter.field_name]]),
        ),
      );
    if (!isWanted) continue;

    const key = isDaily ? `${day[entity]} ${day.date}` : String(day[entity]);
    const total = totals.get(key);
    if (!total) totals.set(key, { ...day });
    else for (const metric of METRICS) total[metric] += day[metric];
  }

  const size = Number(params.page_size);
  const page = Number(params.page);
  const rows = [...totals.values()].map((total) => ({
    dimensions: {
      [entity]: total[entity],
      ...(isDaily && { stat_time_day: `${total.date} 00:00:00` }),
    },
    metrics: Object.fromEntries(
      METRICS.map((metric) => [metric, String(total[metric])]),
    ),
  }));
  return {
    list: rows.slice((page - 1) * size, page * size),
    page_info: {
      page,
      page_size: size,
      total_number: rows.length,
      total_page: Math.ceil(rows.length / size),
    },
  };
}

describe('TikTok Ads results per entity', () => {
  const ctx: AdsAdapterContext = {
    accessToken: 'access-token',
    adAccountId: '7000',
    credentialId: 'credential-1',
    organizationId: 'org-1',
  };
  const timeRange = { since: '2026-03-01', until: '2026-03-07' };
  let adapter: TikTokAdsAdapter;
  let days: Day[];
  let queries: Query[];

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-04-01T12:00:00Z') });
    days = [];
    queries = [];
    const logger = createMockLogger();
    const httpService = {
      get: (_url: string, { params }: { params: Query }) => {
        queries.push(params);
        return of(
          axiosResponse({
            code: 0,
            data: runReport(days, params),
            message: 'OK',
            request_id: 'r-1',
          }),
        );
      },
    } as unknown as HttpService;
    adapter = new TikTokAdsAdapter(
      new TikTokAdsService(httpService, logger),
      {} as TikTokAdsOAuthService,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Lets the service's delay between requests pass without waiting for it. */
  const list = async (params: AdsEntityResultsParams) => {
    const [results] = await Promise.all([
      adapter.listEntityResults(ctx, params),
      vi.runAllTimersAsync(),
    ]);
    return results;
  };

  const day = (fields: Partial<Day>): Day => ({
    ad_id: '100',
    adgroup_id: '10',
    advertiser_id: '7000',
    campaign_id: '1',
    clicks: 10,
    conversion: 0,
    date: '2026-03-02',
    impressions: 1000,
    spend: 5,
    ...fields,
  });

  it('adds up each campaign that delivered in the range', async () => {
    days = [
      day({ spend: 15 }),
      day({ conversion: 2, date: '2026-03-07' }),
      day({ campaign_id: '2' }),
      day({ campaign_id: '3', clicks: 0, impressions: 0, spend: 0 }),
      day({ campaign_id: '4', date: '2026-03-08' }),
    ];

    const results = await list({ level: 'campaign', timeRange });

    expect(results.map((row) => row.entityId)).toEqual(['1', '2']);
    expect(results[0]?.insights).toEqual({
      clicks: 20,
      conversions: 2,
      cpa: 10,
      cpc: 1,
      cpm: 10,
      ctr: 1,
      dateStart: '2026-03-01',
      dateStop: '2026-03-07',
      impressions: 2000,
      platform: 'tiktok',
      spend: 20,
    });
  });

  it('keeps an entity that spent without an impression in the range', async () => {
    days = [day({ impressions: 0, spend: 2 })];

    const [result] = await list({ level: 'campaign', timeRange });

    expect(result?.insights).toMatchObject({ impressions: 0, spend: 2 });
  });

  it('reads only the ad groups of the campaign', async () => {
    days = [day({}), day({ adgroup_id: '20', campaign_id: '2' })];

    const results = await list({ level: 'adset', parentId: '2', timeRange });

    expect(results.map((row) => row.entityId)).toEqual(['20']);
  });

  it('reads only the ads of the ad group', async () => {
    days = [day({}), day({ ad_id: '200', adgroup_id: '20' })];

    const results = await list({ level: 'ad', parentId: '10', timeRange });

    expect(results.map((row) => row.entityId)).toEqual(['100']);
  });

  it('reads every ad of the account, whatever its ad group', async () => {
    days = [day({}), day({ ad_id: '200', adgroup_id: '20' })];

    const results = await list({ level: 'ad', timeRange });

    expect(results.map((row) => row.entityId)).toEqual(['100', '200']);
  });

  it('adds the account up by day over a range longer than one daily report', async () => {
    days = [
      day({ date: '2026-03-07', spend: 9 }),
      day({ date: '2026-01-10' }),
      day({ campaign_id: '2', date: '2026-01-10' }),
      day({ clicks: 0, date: '2026-01-11', impressions: 0, spend: 0 }),
    ];

    const [results] = await Promise.all([
      adapter.listDailyResults(ctx, {
        timeRange: { since: '2026-01-01', until: '2026-03-07' },
      }),
      vi.runAllTimersAsync(),
    ]);

    expect(
      results.map(({ dateStart, dateStop, impressions, spend }) => [
        dateStart,
        dateStop,
        impressions,
        spend,
      ]),
    ).toEqual([
      ['2026-01-10', '2026-01-10', 2000, 10],
      ['2026-03-07', '2026-03-07', 1000, 9],
    ]);
  });

  it('gives one result per campaign for a range longer than one report allows', async () => {
    days = [day({ date: '2024-06-01' }), day({ date: '2026-03-01' })];

    const results = await list({
      level: 'campaign',
      timeRange: { since: '2024-05-01', until: '2026-03-07' },
    });

    expect(results).toHaveLength(1);
    expect(results[0]?.insights).toMatchObject({
      impressions: 2000,
      spend: 10,
    });
  });

  it('asks once, however many campaigns there are', async () => {
    days = Array.from({ length: 50 }, (_, index) =>
      day({ campaign_id: String(index + 1) }),
    );

    const results = await list({ level: 'campaign', timeRange });

    expect(results).toHaveLength(50);
    expect(queries).toHaveLength(1);
  });

  it.each([undefined, '', '1","2'])(
    'refuses the parent %j before asking TikTok',
    async (parentId) => {
      await expect(
        adapter.listEntityResults(ctx, { level: 'adset', parentId, timeRange }),
      ).rejects.toThrow('Invalid TikTok Ads parent ID.');
      expect(queries).toEqual([]);
    },
  );
});
