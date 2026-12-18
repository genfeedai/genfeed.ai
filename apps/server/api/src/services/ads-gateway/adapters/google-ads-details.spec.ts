import { GoogleAdsAdapter } from '@api/services/ads-gateway/adapters/google-ads.adapter';
import { GoogleAdsService } from '@api/services/integrations/google-ads/services/google-ads.service';
import { GoogleAdsAccountsService } from '@api/services/integrations/google-ads/services/google-ads-accounts.service';
import { axiosResponse } from '@api-test/helpers/axios-response';
import type { AdsAdapterContext } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';

type Row = { [field: string]: unknown };
type Tables = Record<string, Row[]>;

const context: AdsAdapterContext = {
  accessToken: 'access-token',
  adAccountId: '1234567890',
  credentialId: 'credential-1',
  organizationId: 'org-1',
};

const range = { timeRange: { since: '2026-03-01', until: '2026-03-07' } };

const camelCase = (field: string): string =>
  field.replace(/_([a-z0-9])/g, (_match, letter: string) =>
    letter.toUpperCase(),
  );

const readField = (row: Row, path: string): unknown =>
  path
    .split('.')
    .map(camelCase)
    .reduce<unknown>(
      (value, key) =>
        value && typeof value === 'object' ? (value as Row)[key] : undefined,
      row,
    );

const isMatch = (row: Row, condition: string): boolean => {
  const [, path, operator, operand] =
    condition.match(/^(\S+) (!=|=|IN|BETWEEN) (.+)$/) ?? [];
  if (!path || !operator || !operand) {
    throw new Error(`Unsupported condition: ${condition}`);
  }
  // Reports are canned per table, so the date range only has to be valid.
  if (operator === 'BETWEEN') {
    return true;
  }
  const value = String(readField(row, path));
  const operands = operand.replace(/[()']/g, '').split(/,\s*/);
  return operands.includes(value) === (operator !== '!=');
};

/** Answers GAQL like Google: filtered rows that hold only selected fields. */
const runQuery = (tables: Tables, query: string): Row[] => {
  const [, select, table, where] =
    query.match(
      /^SELECT (.+) FROM (\w+)(?: WHERE (.+?))?(?: ORDER BY .+?)?(?: LIMIT \d+)?$/,
    ) ?? [];
  if (!select || !table) {
    throw new Error(`Unsupported query: ${query}`);
  }
  const conditions = (where ?? '')
    .replace(/BETWEEN ('[^']+') AND ('[^']+')/g, 'BETWEEN $1..$2')
    .split(' AND ')
    .filter(Boolean);

  return (tables[table] ?? [])
    .filter((row) => conditions.every((condition) => isMatch(row, condition)))
    .map((row) => {
      const result: Row = {};
      for (const path of select.split(/,\s*/)) {
        const value = readField(row, path);
        if (value === undefined) {
          continue;
        }
        const keys = path.split('.').map(camelCase);
        const last = keys.pop() as string;
        let target = result;
        for (const key of keys) {
          target[key] = (target[key] as Row | undefined) ?? {};
          target = target[key] as Row;
        }
        target[last] = value;
      }
      return result;
    });
};

describe('GoogleAdsAdapter details', () => {
  let adapter: GoogleAdsAdapter;
  let failingAsset: string | undefined;
  let failingTable: string | undefined;
  let queries: string[];
  let tables: Tables;

  const campaign = (fields: Row, budget: Row = {}, timeZone?: string): Row => ({
    campaign: {
      advertisingChannelType: 'SEARCH',
      id: '1',
      name: 'Campaign',
      status: 'PAUSED',
      ...fields,
    },
    campaignBudget: budget,
    customer: { timeZone },
  });

  const ad = (fields: Row, status = 'PAUSED'): Row => ({
    adGroup: { id: '10' },
    adGroupAd: { ad: { id: '100', name: 'Ad', ...fields }, status },
    campaign: { advertisingChannelType: 'DISPLAY' },
  });

  const image = (name: string): Row => ({
    asset: {
      imageAsset: { fullSize: { url: `https://images.example/${name}.png` } },
      resourceName: `customers/1234567890/assets/${name}`,
    },
  });

  const video = (name: string): Row => ({
    asset: {
      resourceName: `customers/1234567890/assets/${name}`,
      youtubeVideoAsset: { youtubeVideoId: `yt-${name}` },
    },
  });

  const asset = (name: string): Row => ({
    asset: `customers/1234567890/assets/${name}`,
  });

  beforeEach(() => {
    failingAsset = undefined;
    failingTable = undefined;
    queries = [];
    tables = {};
    const logger = createMockLogger();
    const httpService = {
      post: (_url: string, body: { query: string }) => {
        queries.push(body.query);
        if (
          (failingTable && body.query.includes(` FROM ${failingTable} `)) ||
          (failingAsset && body.query.includes(`/${failingAsset}'`))
        ) {
          return throwError(() =>
            Object.assign(new Error('denied'), { response: { status: 401 } }),
          );
        }
        return of(axiosResponse([{ results: runQuery(tables, body.query) }]));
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

  describe('campaigns', () => {
    it('reads a daily budget and dates in the account time zone', async () => {
      tables.campaign = [
        campaign(
          {
            endDateTime: '2026-12-31 23:59:59',
            startDateTime: '2026-07-01 00:00:00',
          },
          { amountMicros: '12500000' },
          'America/New_York',
        ),
      ];

      const [result] = await adapter.listCampaigns(context);

      expect(result).toMatchObject({
        dailyBudget: 12.5,
        endDate: '2027-01-01T04:59:59.000Z',
        startDate: '2026-07-01T04:00:00.000Z',
      });
      expect(result?.lifetimeBudget).toBeUndefined();
    });

    it('reads a total budget as the lifetime budget', async () => {
      tables.campaign = [
        campaign({}, { amountMicros: '0', totalAmountMicros: '300000000' }),
      ];

      const [result] = await adapter.listCampaigns(context);

      expect(result?.lifetimeBudget).toBe(300);
      expect(result?.dailyBudget).toBeUndefined();
    });

    it.each([
      ['no dates', {}, 'Europe/Paris'],
      ['no time zone', { startDateTime: '2026-07-01 00:00:00' }, undefined],
      ['an unknown zone', { startDateTime: '2026-07-01 00:00:00' }, 'Nowhere'],
    ])(
      'returns no date for a campaign with %s',
      async (_label, fields, zone) => {
        tables.campaign = [campaign(fields, {}, zone)];

        const [result] = await adapter.listCampaigns(context);

        expect(result?.startDate).toBeUndefined();
        expect(result?.endDate).toBeUndefined();
      },
    );

    it('leaves out removed campaigns', async () => {
      tables.campaign = [
        campaign({ id: '1', status: 'REMOVED' }),
        campaign({ id: '2', status: 'ENABLED' }),
      ];

      const results = await adapter.listCampaigns(context);

      expect(results.map((item) => item.id)).toEqual(['2']);
    });
  });

  it('leaves out removed ad groups', async () => {
    tables.ad_group = ['REMOVED', 'PAUSED'].map((status, index) => ({
      adGroup: {
        campaign: 'customers/1234567890/campaigns/1',
        id: String(index),
        name: status,
        status,
      },
      campaign: { id: '1' },
    }));

    const results = await adapter.listAdSets(context, '1');

    expect(results.map((item) => item.name)).toEqual(['PAUSED']);
  });

  describe('ads', () => {
    it('reads a responsive display ad with its image and button', async () => {
      tables.ad_group_ad = [
        ad({
          finalUrls: ['https://example.com'],
          responsiveDisplayAd: {
            callToActionText: 'Shop now',
            descriptions: [{ text: 'Body' }],
            headlines: [{ text: 'Title' }],
            marketingImages: [asset('a'), asset('b')],
          },
        }),
      ];
      tables.asset = [image('a'), image('b')];

      const [result] = await adapter.listAds(context, '10');

      expect(result?.creative).toEqual({
        body: 'Body',
        callToAction: 'Shop now',
        imageUrl: 'https://images.example/a.png',
        linkUrl: 'https://example.com',
        thumbnailUrl: 'https://images.example/a.png',
        title: 'Title',
        videoId: undefined,
      });
    });

    it('reads a Demand Gen image ad that only has square images', async () => {
      tables.ad_group_ad = [
        ad({
          demandGenMultiAssetAd: {
            callToActionText: 'Learn more',
            descriptions: [{ text: 'Body' }],
            headlines: [{ text: 'Title' }],
            squareMarketingImages: [asset('square')],
          },
        }),
      ];
      tables.asset = [image('square')];

      const [result] = await adapter.listAds(context, '10');

      expect(result?.creative).toMatchObject({
        body: 'Body',
        callToAction: 'Learn more',
        imageUrl: 'https://images.example/square.png',
        title: 'Title',
      });
    });

    it('reads an uploaded image ad without looking up assets', async () => {
      tables.ad_group_ad = [
        ad({ imageAd: { imageUrl: 'https://images.example/banner.png' } }),
      ];

      const [result] = await adapter.listAds(context, '10');

      expect(result?.creative?.imageUrl).toBe(
        'https://images.example/banner.png',
      );
      expect(queries).toHaveLength(1);
    });

    it.each([
      ['in-stream', { videoAd: { video: asset('clip') } }],
      ['responsive', { videoResponsiveAd: { videos: [asset('clip')] } }],
      [
        'Demand Gen',
        { demandGenVideoResponsiveAd: { videos: [asset('clip')] } },
      ],
    ])('reads the video of an %s video ad', async (_label, fields) => {
      tables.ad_group_ad = [ad(fields)];
      tables.asset = [video('clip'), video('unrelated')];

      const [result] = await adapter.listAds(context, '10');

      expect(result?.creative?.videoId).toBe('yt-clip');
      expect(result?.creative?.thumbnailUrl).toBe(
        'https://img.youtube.com/vi/yt-clip/hqdefault.jpg',
      );
    });

    it.each([
      ['skippable', { inStream: { actionButtonLabel: 'Shop now' } }],
      ['bumper', { bumper: { actionButtonLabel: 'Shop now' } }],
      ['non-skippable', { nonSkippable: { actionButtonLabel: 'Shop now' } }],
    ])('reads the button of a %s video ad', async (_label, videoAd) => {
      tables.ad_group_ad = [ad({ videoAd })];

      const [result] = await adapter.listAds(context, '10');

      expect(result?.creative?.callToAction).toBe('Shop now');
    });

    it('reads the button of a responsive video ad', async () => {
      tables.ad_group_ad = [
        ad({ videoResponsiveAd: { callToActions: [{ text: 'Shop now' }] } }),
      ];

      const [result] = await adapter.listAds(context, '10');

      expect(result?.creative?.callToAction).toBe('Shop now');
    });

    it.each([
      ['SHOP_NOW', 'SHOP_NOW'],
      ['UNKNOWN', undefined],
    ])(
      'reads the %s button of a Demand Gen video ad from its asset',
      async (callToAction, expectedButton) => {
        tables.ad_group_ad = [
          ad({
            demandGenVideoResponsiveAd: {
              callToActions: [asset('button')],
              videos: [asset('clip')],
            },
          }),
        ];
        tables.asset = [
          video('clip'),
          {
            asset: {
              callToActionAsset: { callToAction },
              resourceName: 'customers/1234567890/assets/button',
            },
          },
        ];

        const [result] = await adapter.listAds(context, '10');

        expect(result?.creative?.callToAction).toBe(expectedButton);
        expect(result?.creative?.videoId).toBe('yt-clip');
      },
    );

    it('keeps the previews it can read when one lookup fails', async () => {
      const names = Array.from({ length: 1001 }, (_, index) => `clip-${index}`);
      tables.ad_group_ad = names.map((name, index) =>
        ad({ id: String(index), videoAd: { video: asset(name) } }),
      );
      tables.asset = names.map(video);
      failingAsset = 'clip-0';

      const results = await adapter.listAds(context, '10');

      expect(results).toHaveLength(1001);
      expect(results[0]?.creative?.videoId).toBeUndefined();
      expect(results[1000]?.creative?.videoId).toBe('yt-clip-1000');
    });

    it('returns no preview for a text ad', async () => {
      tables.ad_group_ad = [
        ad({ responsiveSearchAd: { headlines: [{ text: 'Title' }] } }),
      ];

      const [result] = await adapter.listAds(context, '10');

      expect(result?.creative?.title).toBe('Title');
      expect(result?.creative?.imageUrl).toBeUndefined();
      expect(result?.creative?.thumbnailUrl).toBeUndefined();
      expect(result?.creative?.videoId).toBeUndefined();
    });

    it('still lists ads when their previews cannot be read', async () => {
      tables.ad_group_ad = [ad({ videoAd: { video: asset('clip') } })];
      failingTable = 'asset';

      const [result] = await adapter.listAds(context, '10');

      expect(result?.id).toBe('100');
      expect(result?.creative?.thumbnailUrl).toBeUndefined();
    });

    it('leaves out removed ads', async () => {
      tables.ad_group_ad = [ad({ id: '1' }, 'REMOVED'), ad({ id: '2' })];

      const results = await adapter.listAds(context, '10');

      expect(results.map((item) => item.id)).toEqual(['2']);
    });
  });

  describe('results', () => {
    const metrics = {
      averageCpc: 500000,
      averageCpm: 20000000,
      clicks: '40',
      conversions: 4,
      conversionsValue: 60,
      costMicros: '20000000',
      ctr: 0.04,
      impressions: '1000',
    };
    const expected = {
      clicks: 40,
      conversions: 4,
      cpa: 5,
      cpc: 0.5,
      cpm: 20,
      ctr: 4,
      impressions: 1000,
      revenue: 60,
      roas: 3,
      spend: 20,
    };

    const names = {
      adGroup: { id: '10', name: 'Group' },
      adGroupAd: { ad: { id: '100', name: 'Ad' } },
      campaign: { id: '1', name: 'Campaign', status: 'ENABLED' },
    };

    const readEveryLevel = () =>
      Promise.all([
        adapter.getCampaignInsights(context, '1', range),
        adapter.getAdSetInsights(context, '10', range),
        adapter.getAdInsights(context, '100', range),
        adapter
          .getTopPerformers(context)
          .then(([performer]) => performer?.insights),
      ]);

    it('reports the same numbers at every level', async () => {
      for (const table of ['campaign', 'ad_group', 'ad_group_ad']) {
        tables[table] = [{ ...names, metrics }];
      }

      for (const insights of await readEveryLevel()) {
        expect(insights).toMatchObject(expected);
      }
    });

    it('makes up no cost or return when nothing was clicked', async () => {
      const noClicks = { costMicros: '0', impressions: '10' };
      for (const table of ['campaign', 'ad_group', 'ad_group_ad']) {
        tables[table] = [{ ...names, metrics: noClicks }];
      }

      for (const insights of await readEveryLevel()) {
        expect(insights).toMatchObject({
          clicks: 0,
          cpc: 0,
          cpm: 0,
          ctr: 0,
          impressions: 10,
          spend: 0,
        });
        expect(insights?.cpa).toBeUndefined();
        expect(insights?.roas).toBeUndefined();
      }
    });
  });
});
