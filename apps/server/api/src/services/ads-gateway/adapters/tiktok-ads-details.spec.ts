import { TikTokAdsAdapter } from '@api/services/ads-gateway/adapters/tiktok-ads.adapter';
import { TikTokAdsService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads.service';
import type { TikTokAdsOAuthService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads-oauth.service';
import { axiosResponse } from '@api-test/helpers/axios-response';
import type { AdsAdapterContext } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
type Query = Record<string, string | number | undefined>;
type ReportFilter = {
  field_name: string;
  filter_type: string;
  filter_value: string;
};

const context: AdsAdapterContext = {
  accessToken: 'access-token',
  adAccountId: 'advertiser-1',
  credentialId: 'credential-1',
  organizationId: 'org-1',
};

const LIST_FILTERS: Record<string, string> = {
  adgroup_ids: 'adgroup_id',
  campaign_ids: 'campaign_id',
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Like TikTok: GET only, one page of at most 1000 at a time, errors in the body. */
function createTikTokService(tables: Record<string, Row[]>) {
  const reply = (data: unknown) =>
    of(axiosResponse({ code: 0, data, message: 'OK', request_id: 'r-1' }));
  const reject = (message: string) =>
    of(axiosResponse({ code: 40002, data: {}, message, request_id: 'r-1' }));

  const page = (rows: Row[], params: Query) => {
    const size = Number(params.page_size ?? 10);
    const number = Number(params.page ?? 1);
    if (size > 1000) return reject('page_size must be 1-1000');
    return reply({
      list: rows.slice((number - 1) * size, number * size),
      page_info: {
        page: number,
        page_size: size,
        total_number: rows.length,
        total_page: Math.ceil(rows.length / size),
      },
    });
  };

  const report = (params: Query) => {
    const dimensions = JSON.parse(String(params.dimensions)) as string[];
    const metrics = JSON.parse(String(params.metrics)) as string[];
    const filters = JSON.parse(
      String(params.filtering ?? '[]'),
    ) as ReportFilter[];
    const isDaily = dimensions.includes('stat_time_day');
    const start = Date.parse(String(params.start_date));
    const end = Date.parse(String(params.end_date));
    if ((end - start) / DAY_MS >= (isDaily ? 30 : 365))
      return reject('The date range is too long');

    const totals = new Map<string, Row>();
    for (const row of tables[String(params.data_level)] ?? []) {
      const day = Date.parse(String(row.stat_time_day));
      const isWanted = filters.every((filter) =>
        (JSON.parse(filter.filter_value) as string[]).includes(
          String(row[LIST_FILTERS[filter.field_name] ?? 'ad_id']),
        ),
      );
      if (day < start || day > end || !isWanted) continue;

      const key = dimensions.map((name) => row[name]).join('|');
      const total = { ...row };
      for (const metric of ['clicks', 'conversion', 'impressions', 'spend'])
        total[metric] =
          Number(totals.get(key)?.[metric] ?? 0) + Number(row[metric]);
      totals.set(key, total);
    }

    const rows = [...totals.values()].map((total) => {
      const clicks = Number(total.clicks);
      const impressions = Number(total.impressions);
      const spend = Number(total.spend);
      const values: Row = {
        ...total,
        cost_per_conversion: spend / (Number(total.conversion) || 1),
        cpc: spend / (clicks || 1),
        cpm: (spend / (impressions || 1)) * 1000,
        ctr: (clicks / (impressions || 1)) * 100,
      };
      return {
        dimensions: Object.fromEntries(
          dimensions.map((name) => [name, values[name]]),
        ),
        metrics: Object.fromEntries(
          metrics.map((name) => [name, String(values[name] ?? 0)]),
        ),
      };
    });
    return page(rows, params);
  };

  const get = (url: string, { params }: { params: Query }) => {
    const path = url.replace(/^.*\/open_api\/v1\.3\/|\/$/g, '');
    const rows = tables[path];

    if (path === 'report/integrated/get') return report(params);
    if (!rows) return reject(`No permission for ${path}`);

    for (const [param, limit] of [
      ['video_ids', 60],
      ['image_ids', 100],
      ['advertiser_ids', 100],
    ] as const) {
      if (!params[param]) continue;
      const ids = JSON.parse(String(params[param])) as string[];
      if (ids.length > limit) return reject(`Too many ${param}`);
      return reply({
        list: rows.filter((row) =>
          ids.includes(String(row[param.replace(/s$/, '')])),
        ),
      });
    }

    const filtering = JSON.parse(String(params.filtering ?? '{}')) as Record<
      string,
      string[]
    >;
    return page(
      rows.filter((row) =>
        Object.entries(filtering).every(([name, ids]) =>
          ids.includes(String(row[LIST_FILTERS[name] ?? name])),
        ),
      ),
      params,
    );
  };

  return new TikTokAdsService(
    { get } as unknown as HttpService,
    createMockLogger(),
  );
}

function createTikTok(
  tables: Record<string, Row[]>,
  authorizedIds: string[] = [],
) {
  return new TikTokAdsAdapter(createTikTokService(tables), {
    listAuthorizedAdvertiserIds: async () => authorizedIds,
  } as unknown as TikTokAdsOAuthService);
}

/** Lets the service's delay between requests pass without waiting for it. */
async function read<T>(request: Promise<T>): Promise<T> {
  const settled = request.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.runAllTimersAsync();
  const result = await settled;
  if ('error' in result) throw result.error;
  return result.value;
}

function rows(count: number, create: (index: number) => Row): Row[] {
  return Array.from({ length: count }, (_, index) => create(index));
}

function campaignRow(values: Row = {}): Row {
  return {
    budget: 50,
    budget_mode: 'BUDGET_MODE_DAY',
    campaign_id: 'campaign-1',
    campaign_name: 'Campaign',
    create_time: '2026-01-01 00:00:00',
    objective_type: 'TRAFFIC',
    operation_status: 'DISABLE',
    ...values,
  };
}

function adGroupRow(values: Row = {}): Row {
  return {
    adgroup_id: 'ad-group-1',
    adgroup_name: 'Ad group',
    budget: 20,
    budget_mode: 'BUDGET_MODE_DAY',
    campaign_id: 'campaign-1',
    operation_status: 'DISABLE',
    optimization_goal: 'CLICK',
    schedule_end_time: '2036-01-01 00:00:00',
    schedule_start_time: '2026-03-01 08:00:00',
    schedule_type: 'SCHEDULE_FROM_NOW',
    ...values,
  };
}

function adRow(values: Row = {}): Row {
  return {
    ad_id: 'ad-1',
    ad_name: 'Ad',
    ad_text: 'Ad text',
    adgroup_id: 'ad-group-1',
    operation_status: 'ENABLE',
    ...values,
  };
}

function reportRow(values: Row = {}): Row {
  return {
    campaign_id: 'campaign-1',
    campaign_name: 'Campaign',
    clicks: 10,
    conversion: 2,
    impressions: 1000,
    spend: 5,
    stat_time_day: '2026-03-01',
    ...values,
  };
}

describe('TikTok ads gateway reads', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-04-01T12:00:00Z') });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads every authorized account with its currency, time zone and status', async () => {
    const advertiser = (id: string) => ({
      advertiser_id: id,
      currency: 'EUR',
      name: 'Advertiser',
      status: 'STATUS_ENABLE',
      timezone: 'Europe/Paris',
    });
    const adapter = createTikTok(
      {
        'advertiser/info': [
          advertiser('advertiser-1'),
          advertiser('advertiser-2'),
          advertiser('advertiser-3'),
        ],
      },
      ['advertiser-1', 'advertiser-2'],
    );

    // The gateway lists accounts before one is chosen.
    const accounts = adapter.getAdAccounts({ ...context, adAccountId: '' });
    await expect(read(accounts)).resolves.toEqual(
      ['advertiser-1', 'advertiser-2'].map((id) => ({
        currency: 'EUR',
        id,
        name: 'Advertiser',
        platform: 'tiktok',
        status: 'STATUS_ENABLE',
        timezone: 'Europe/Paris',
      })),
    );
  });

  describe('campaigns', () => {
    it('reads the budget in account currency and no start date', async () => {
      const adapter = createTikTok({ 'campaign/get': [campaignRow()] });

      await expect(read(adapter.listCampaigns(context))).resolves.toEqual([
        {
          dailyBudget: 50,
          id: 'campaign-1',
          name: 'Campaign',
          objective: 'TRAFFIC',
          platform: 'tiktok',
          status: 'DISABLE',
        },
      ]);
    });

    it.each([
      ['BUDGET_MODE_TOTAL', 500, { lifetimeBudget: 500 }],
      ['BUDGET_MODE_DYNAMIC_DAILY_BUDGET', 500, { dailyBudget: 500 }],
      ['BUDGET_MODE_INFINITE', 0, {}],
    ])('reads budget mode %s', async (budgetMode, budget, expected) => {
      const adapter = createTikTok({
        'campaign/get': [campaignRow({ budget, budget_mode: budgetMode })],
      });

      const [campaign] = await read(adapter.listCampaigns(context));

      expect({
        dailyBudget: campaign.dailyBudget,
        lifetimeBudget: campaign.lifetimeBudget,
      }).toEqual(expected);
    });

    it('lists campaigns past the first page', async () => {
      const adapter = createTikTok({
        'campaign/get': rows(2100, (index) =>
          campaignRow({ campaign_id: `campaign-${index}` }),
        ),
      });

      const campaigns = await read(adapter.listCampaigns(context));

      expect(new Set(campaigns.map((campaign) => campaign.id)).size).toBe(2100);
    });
  });

  describe('ad groups', () => {
    it('reads budget, goal, status and schedule', async () => {
      const adapter = createTikTok({
        'adgroup/get': [
          adGroupRow({
            budget: 300,
            budget_mode: 'BUDGET_MODE_TOTAL',
            schedule_end_time: '2026-03-31 20:00:00',
            schedule_type: 'SCHEDULE_START_END',
          }),
          adGroupRow({ adgroup_id: 'other', campaign_id: 'campaign-2' }),
        ],
      });

      await expect(
        read(adapter.listAdSets(context, 'campaign-1')),
      ).resolves.toEqual([
        {
          campaignId: 'campaign-1',
          endDate: '2026-03-31T20:00:00Z',
          id: 'ad-group-1',
          lifetimeBudget: 300,
          name: 'Ad group',
          optimizationGoal: 'CLICK',
          platform: 'tiktok',
          startDate: '2026-03-01T08:00:00Z',
          status: 'DISABLE',
        },
      ]);
    });

    it('leaves out the end date of an ad group that runs without one', async () => {
      const adapter = createTikTok({ 'adgroup/get': [adGroupRow()] });

      const [adGroup] = await read(adapter.listAdSets(context, 'campaign-1'));

      expect(adGroup.dailyBudget).toBe(20);
      expect(adGroup.endDate).toBeUndefined();
    });

    it('leaves out the budget when the campaign holds it', async () => {
      const adapter = createTikTok({
        'adgroup/get': [
          adGroupRow({ budget: 0, budget_mode: 'BUDGET_MODE_INFINITE' }),
        ],
      });

      const [adGroup] = await read(adapter.listAdSets(context, 'campaign-1'));

      expect(adGroup.dailyBudget).toBeUndefined();
      expect(adGroup.lifetimeBudget).toBeUndefined();
    });

    it('lists ad groups past the first page', async () => {
      const adapter = createTikTok({
        'adgroup/get': rows(1001, (index) =>
          adGroupRow({ adgroup_id: `ad-group-${index}` }),
        ),
      });

      await expect(
        read(adapter.listAdSets(context, 'campaign-1')),
      ).resolves.toHaveLength(1001);
    });
  });

  describe('ads', () => {
    it('reads a video ad with its cover', async () => {
      const adapter = createTikTok({
        'ad/get': [
          adRow({
            call_to_action: 'LEARN_MORE',
            landing_page_url: 'https://example.com',
            video_id: 'video-1',
          }),
        ],
        'file/video/ad/info': [
          {
            video_cover_url: 'https://example.com/cover.jpg',
            video_id: 'video-1',
          },
        ],
      });

      await expect(
        read(adapter.listAds(context, 'ad-group-1')),
      ).resolves.toEqual([
        {
          adSetId: 'ad-group-1',
          creative: {
            body: 'Ad text',
            callToAction: 'LEARN_MORE',
            linkUrl: 'https://example.com',
            thumbnailUrl: 'https://example.com/cover.jpg',
            videoId: 'video-1',
          },
          id: 'ad-1',
          name: 'Ad',
          platform: 'tiktok',
          status: 'ENABLE',
        },
      ]);
    });

    it('reads the first image of an image ad', async () => {
      const adapter = createTikTok({
        'ad/get': [adRow({ image_ids: ['image-1', 'image-2'] })],
        'file/image/ad/info': [
          { image_id: 'image-2', image_url: 'https://example.com/2.jpg' },
          { image_id: 'image-1', image_url: 'https://example.com/1.jpg' },
        ],
      });

      const [ad] = await read(adapter.listAds(context, 'ad-group-1'));

      expect(ad.creative).toEqual({
        body: 'Ad text',
        imageUrl: 'https://example.com/1.jpg',
      });
    });

    it('still lists ads when the token cannot read the media library', async () => {
      const adapter = createTikTok({
        'ad/get': [adRow({ image_ids: ['image-1'], video_id: 'video-1' })],
      });

      const [ad] = await read(adapter.listAds(context, 'ad-group-1'));

      expect(ad.id).toBe('ad-1');
      expect(ad.creative).toEqual({ body: 'Ad text', videoId: 'video-1' });
    });

    it('reads covers for more videos than one request allows', async () => {
      const adapter = createTikTok({
        'ad/get': rows(70, (index) =>
          adRow({ ad_id: `ad-${index}`, video_id: `video-${index}` }),
        ),
        'file/video/ad/info': rows(70, (index) => ({
          video_cover_url: `https://example.com/${index}.jpg`,
          video_id: `video-${index}`,
        })),
      });

      const ads = await read(adapter.listAds(context));

      expect(ads.map((ad) => ad.creative?.thumbnailUrl)).toEqual(
        rows(70, () => ({})).map((_, i) => `https://example.com/${i}.jpg`),
      );
    });
  });

  describe('results', () => {
    const timeRange = { since: '2026-01-01', until: '2026-03-31' };

    it('adds up one campaign over a range longer than 30 days', async () => {
      const adapter = createTikTok({
        AUCTION_CAMPAIGN: [
          reportRow({ stat_time_day: '2026-01-01' }),
          reportRow({ stat_time_day: '2026-03-31' }),
          reportRow({ campaign_id: 'campaign-2' }),
        ],
      });

      await expect(
        read(adapter.getCampaignInsights(context, 'campaign-1', { timeRange })),
      ).resolves.toEqual({
        clicks: 20,
        conversions: 4,
        cpa: 2.5,
        cpc: 0.5,
        cpm: 5,
        ctr: 1,
        dateStart: '2026-01-01',
        dateStop: '2026-03-31',
        impressions: 2000,
        platform: 'tiktok',
        spend: 10,
      });
    });

    it('reads ad group and ad results by their own ID', async () => {
      const adapter = createTikTok({
        AUCTION_AD: [
          reportRow({ ad_id: 'ad-1', spend: 3 }),
          reportRow({ ad_id: 'ad-2', spend: 100 }),
        ],
        AUCTION_ADGROUP: [
          reportRow({ adgroup_id: 'ad-group-1', spend: 7 }),
          reportRow({ adgroup_id: 'ad-group-2', spend: 100 }),
        ],
      });

      const adGroup = await read(
        adapter.getAdSetInsights(context, 'ad-group-1', { timeRange }),
      );
      const ad = await read(
        adapter.getAdInsights(context, 'ad-1', { timeRange }),
      );

      expect([adGroup.spend, ad.spend]).toEqual([7, 3]);
    });

    it('adds up a range longer than one report allows', async () => {
      const adapter = createTikTok({
        AUCTION_CAMPAIGN: [
          reportRow({ stat_time_day: '2024-06-01' }),
          reportRow({ stat_time_day: '2026-03-01' }),
        ],
      });

      const insights = await read(
        adapter.getCampaignInsights(context, 'campaign-1', {
          timeRange: { since: '2024-06-01', until: '2026-03-31' },
        }),
      );

      expect(insights).toMatchObject({ clicks: 20, ctr: 1, spend: 10 });
    });

    it('returns zeros for a campaign without delivery', async () => {
      const adapter = createTikTok({ AUCTION_CAMPAIGN: [] });

      const insights = await read(
        adapter.getCampaignInsights(context, 'campaign-1', { timeRange }),
      );

      expect(insights).toMatchObject({ clicks: 0, impressions: 0, spend: 0 });
    });

    it('ranks campaigns, not days', async () => {
      const adapter = createTikTok({
        AUCTION_CAMPAIGN: [
          reportRow({ spend: 5, stat_time_day: '2026-03-04' }),
          reportRow({ spend: 5, stat_time_day: '2026-03-03' }),
          reportRow({
            campaign_id: 'campaign-2',
            campaign_name: 'Best campaign',
            spend: 40,
            stat_time_day: '2026-03-02',
          }),
        ],
      });

      const performers = await read(
        adapter.getTopPerformers(context, { metric: 'spend' }),
      );

      expect(
        performers.map(({ id, name, value }) => ({ id, name, value })),
      ).toEqual([
        { id: 'campaign-2', name: 'Best campaign', value: 40 },
        { id: 'campaign-1', name: 'Campaign', value: 10 },
      ]);
    });
  });

  it('gives the ad performance sync one row per day past 30 days', async () => {
    const days = rows(31, (index) =>
      reportRow({
        stat_time_day: new Date(Date.parse('2026-03-01') + index * DAY_MS)
          .toISOString()
          .slice(0, 10),
      }),
    );
    const service = createTikTokService({ AUCTION_CAMPAIGN: days });

    const insights = await read(
      service.getCampaignInsights('token', 'advertiser-1', 'campaign-1', {
        endDate: '2026-03-31',
        startDate: '2026-03-01',
      }),
    );

    expect(insights.map((insight) => insight.statTimeDay)).toEqual(
      days.map((day) => day.stat_time_day),
    );
    expect(insights[0]).toMatchObject({
      clicks: 10,
      conversions: 2,
      costPerConversion: 2.5,
      impressions: 1000,
      spend: 5,
    });
  });
});
