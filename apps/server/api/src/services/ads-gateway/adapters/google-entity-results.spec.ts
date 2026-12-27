import { GoogleAdsAdapter } from '@api/services/ads-gateway/adapters/google-ads.adapter';
import { GoogleAdsService } from '@api/services/integrations/google-ads/services/google-ads.service';
import { GoogleAdsAccountsService } from '@api/services/integrations/google-ads/services/google-ads-accounts.service';
import { axiosResponse } from '@api-test/helpers/axios-response';
import type { AdsAdapterContext } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';

type Day = {
  ad: string;
  adGroup: string;
  campaign: string;
  clicks?: number;
  conversions?: number;
  costMicros?: number;
  date: string;
  impressions?: number;
  value?: number;
};

const ENTITY_FIELDS = {
  ad_group: { field: 'ad_group.id', key: 'adGroup' },
  ad_group_ad: { field: 'ad_group_ad.ad.id', key: 'ad' },
  campaign: { field: 'campaign.id', key: 'campaign' },
  customer: { field: 'segments.date', key: 'date' },
} as const;

type Resource = keyof typeof ENTITY_FIELDS;

const toEntity = (resource: Resource, id: string) =>
  ({
    ad_group: { adGroup: { id } },
    ad_group_ad: { adGroupAd: { ad: { id } } },
    campaign: { campaign: { id } },
    customer: { segments: { date: id } },
  })[resource];

/** Adds delivery up like a Google Ads report that does not select a date. */
const runReport = (days: Day[], query: string) => {
  const [, id, resource, where = ''] =
    query.match(/^SELECT (\S+), .+ FROM (\w+)(?: WHERE (.+))?$/) ?? [];
  const entity = ENTITY_FIELDS[resource as Resource];
  if (!entity || id !== entity.field) {
    throw new Error(`Unsupported query: ${query}`);
  }
  const [, campaign] = where.match(/campaign\.id = (\S+)/) ?? [];
  const [, adGroup] = where.match(/ad_group\.id = (\S+)/) ?? [];
  const [, since = '', until = '9999'] =
    where.match(/segments\.date BETWEEN '(\S+)' AND '(\S+)'/) ?? [];
  const matching = days.filter(
    (day) =>
      (!campaign || day.campaign === campaign) &&
      (!adGroup || day.adGroup === adGroup) &&
      (!where.includes('metrics.impressions > 0') || !!day.impressions) &&
      day.date >= since &&
      day.date <= until,
  );
  const entityIds = new Set(matching.map((day) => day[entity.key]));

  return [...entityIds].map((entityId) => {
    const rows = matching.filter((day) => day[entity.key] === entityId);
    const sum = (
      key: 'clicks' | 'conversions' | 'costMicros' | 'impressions' | 'value',
    ) => rows.reduce((total, row) => total + (row[key] ?? 0), 0);
    const clicks = sum('clicks');
    const impressions = sum('impressions');
    return {
      ...toEntity(resource as Resource, entityId),
      metrics: {
        averageCpc: clicks ? sum('costMicros') / clicks : undefined,
        clicks: String(clicks),
        conversions: sum('conversions'),
        conversionsValue: sum('value'),
        costMicros: String(sum('costMicros')),
        ctr: impressions ? clicks / impressions : undefined,
        impressions: String(impressions),
      },
    };
  });
};

describe('Google Ads results per entity', () => {
  const ctx: AdsAdapterContext = {
    accessToken: 'access-token',
    adAccountId: '1234567890',
    credentialId: 'credential-1',
    organizationId: 'org-1',
  };
  const timeRange = { since: '2026-03-01', until: '2026-03-07' };
  let adapter: GoogleAdsAdapter;
  let days: Day[];
  let queries: string[];

  beforeEach(() => {
    days = [];
    queries = [];
    const logger = createMockLogger();
    const httpService = {
      post: (_url: string, body: { query: string }) => {
        queries.push(body.query);
        return of(axiosResponse([{ results: runReport(days, body.query) }]));
      },
    } as unknown as HttpService;
    const service = new GoogleAdsService(
      { get: () => 'developer-token' } as never,
      {} as never,
      httpService,
      logger,
    );
    adapter = new GoogleAdsAdapter(
      service,
      new GoogleAdsAccountsService({} as never, service, logger),
      logger,
    );
  });

  const day = (fields: Partial<Day>): Day => ({
    ad: '100',
    adGroup: '10',
    campaign: '1',
    date: '2026-03-02',
    impressions: 100,
    ...fields,
  });

  it('adds up each campaign that delivered in the range', async () => {
    days = [
      day({ clicks: 10, costMicros: 15_000_000, impressions: 1000 }),
      day({
        clicks: 10,
        conversions: 2,
        costMicros: 5_000_000,
        date: '2026-03-07',
        impressions: 1000,
        value: 40,
      }),
      day({ campaign: '2' }),
      day({ campaign: '3', impressions: 0 }),
      day({ campaign: '4', date: '2026-03-08' }),
    ];

    const results = await adapter.listEntityResults(ctx, {
      level: 'campaign',
      timeRange,
    });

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
      platform: 'google',
      revenue: 40,
      roas: 2,
      spend: 20,
    });
  });

  it('keeps an entity that spent without an impression in the range', async () => {
    days = [day({ clicks: 1, costMicros: 2_000_000, impressions: 0 })];

    const [result] = await adapter.listEntityResults(ctx, {
      level: 'campaign',
      timeRange,
    });

    expect(result?.insights).toMatchObject({ impressions: 0, spend: 2 });
  });

  it('reads only the ad groups of the campaign', async () => {
    days = [
      day({ adGroup: '10', campaign: '1' }),
      day({ adGroup: '20', campaign: '2' }),
    ];

    const results = await adapter.listEntityResults(ctx, {
      level: 'adset',
      parentId: '2',
      timeRange,
    });

    expect(results.map((row) => row.entityId)).toEqual(['20']);
  });

  it('reads only the ads of the ad group', async () => {
    days = [
      day({ ad: '100', adGroup: '10' }),
      day({ ad: '200', adGroup: '20' }),
    ];

    const results = await adapter.listEntityResults(ctx, {
      level: 'ad',
      parentId: '10',
      timeRange,
    });

    expect(results.map((row) => row.entityId)).toEqual(['100']);
  });

  it('reads every ad of the account that ran, whatever its ad group', async () => {
    days = [
      day({ ad: '100', adGroup: '10' }),
      day({ ad: '200', adGroup: '20', campaign: '2' }),
      day({ ad: '300', impressions: 0 }),
    ];

    const results = await adapter.listEntityResults(ctx, {
      level: 'ad',
      timeRange,
    });

    expect(results.map((row) => row.entityId)).toEqual(['100', '200']);
  });

  it('adds the account up by day, in order, without idle days', async () => {
    days = [
      day({ costMicros: 3_000_000, date: '2026-03-05' }),
      day({ campaign: '2', costMicros: 1_000_000, date: '2026-03-02' }),
      day({ costMicros: 1_000_000, date: '2026-03-02' }),
      day({ date: '2026-03-03', impressions: 0 }),
      day({ date: '2026-03-08' }),
    ];

    const results = await adapter.listDailyResults(ctx, { timeRange });

    expect(
      results.map(({ dateStart, dateStop, impressions, spend }) => [
        dateStart,
        dateStop,
        impressions,
        spend,
      ]),
    ).toEqual([
      ['2026-03-02', '2026-03-02', 200, 2],
      ['2026-03-05', '2026-03-05', 100, 3],
    ]);
  });

  it.each(['', '1) OR (1=1', "1'"])(
    'refuses the ad id %j before asking Google',
    async (adId) => {
      await expect(adapter.listAdsByIds(ctx, ['1', adId])).rejects.toThrow(
        'Invalid Google Ads ad ID.',
      );
      expect(queries).toEqual([]);
    },
  );

  it('asks once, however many campaigns there are', async () => {
    days = Array.from({ length: 50 }, (_, index) =>
      day({ campaign: String(index + 1) }),
    );

    const results = await adapter.listEntityResults(ctx, {
      level: 'campaign',
      timeRange,
    });

    expect(results).toHaveLength(50);
    expect(queries).toHaveLength(1);
  });

  it.each([undefined, '', '1 OR campaign.id != 1', "1'"])(
    'refuses the parent %j before asking Google',
    async (parentId) => {
      await expect(
        adapter.listEntityResults(ctx, { level: 'adset', parentId, timeRange }),
      ).rejects.toThrow('Invalid Google Ads parent ID.');
      expect(queries).toEqual([]);
    },
  );
});
