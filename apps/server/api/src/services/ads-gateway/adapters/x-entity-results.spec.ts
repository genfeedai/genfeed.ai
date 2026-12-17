import { XAdsAdapter } from '@api/services/ads-gateway/adapters/x-ads.adapter';
import { XAdsService } from '@api/services/integrations/x-ads/services/x-ads.service';
import type { XAdsOAuthService } from '@api/services/integrations/x-ads/services/x-ads-oauth.service';
import type { AdsAdapterContext } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import { beforeEach, describe, expect, it } from 'vitest';

type Query = Record<string, string>;

interface Activity {
  campaignId: string;
  clicks?: number;
  day: string;
  entity: 'CAMPAIGN' | 'LINE_ITEM' | 'PROMOTED_TWEET';
  id: string;
  impressions?: number;
  lineItemId?: string;
  saleMicro?: number;
  spendMicro?: number;
}

const ctx: AdsAdapterContext = {
  accessToken: 'token',
  accessTokenSecret: 'secret',
  adAccountId: 'account-1',
  credentialId: 'credential-1',
  organizationId: 'organization-1',
};

const DAY_MS = 24 * 60 * 60 * 1000;
const ACTIVE_ENTITIES_PATH = 'stats/accounts/account-1/active_entities';
const STATS_PATH = 'stats/accounts/account-1';

/** Keeps delivery per day and refuses what X refuses: too many ids or days. */
class FakeXAdsReporting {
  activity: Activity[] = [];
  readonly requests: Array<{ path: string; query: Query }> = [];

  createAdsClient() {
    return {
      get: async (path: string, query: Query) => {
        this.requests.push({ path, query });
        if (path === ACTIVE_ENTITIES_PATH) {
          return { data: this.activeEntities(query) };
        }
        if (path === STATS_PATH) {
          return { data: this.stats(query) };
        }
        throw new Error(`Unexpected X request: ${path}`);
      },
    };
  }

  private inWindow(query: Query, maxDays: number): Activity[] {
    const start = Date.parse(query.start_time);
    const end = Date.parse(query.end_time);
    if (end - start > maxDays * DAY_MS) {
      throw new Error(`X accepts at most ${maxDays} days`);
    }
    return this.activity.filter((row) => {
      const day = Date.parse(row.day);
      return row.entity === query.entity && day >= start && day < end;
    });
  }

  private activeEntities(query: Query) {
    const rows = this.inWindow(query, 90).filter(
      (row) =>
        (!query.campaign_ids || query.campaign_ids === row.campaignId) &&
        (!query.line_item_ids || query.line_item_ids === row.lineItemId),
    );
    return [...new Set(rows.map((row) => row.id))].map((id) => ({
      entity_id: id,
    }));
  }

  private stats(query: Query) {
    const ids = query.entity_ids.split(',');
    if (ids.length > 20) {
      throw new Error('X accepts at most 20 ids');
    }
    const rows = this.inWindow(query, 7).filter(
      () => query.placement === 'ALL_ON_TWITTER',
    );
    return ids.map((id) => ({
      id,
      id_data: rows
        .filter((row) => row.id === id)
        .map((row) => ({
          metrics:
            query.metric_groups === 'WEB_CONVERSION'
              ? {
                  conversion_purchases: row.saleMicro
                    ? { post_engagement: [1], sale_amount: [row.saleMicro] }
                    : null,
                }
              : {
                  billed_charge_local_micro: [row.spendMicro ?? 0],
                  clicks: [row.clicks ?? 0],
                  impressions: [row.impressions ?? 0],
                },
        })),
    }));
  }
}

describe('X Ads results per entity', () => {
  let api: FakeXAdsReporting;
  let adapter: XAdsAdapter;

  beforeEach(() => {
    api = new FakeXAdsReporting();
    const logger = createMockLogger();
    adapter = new XAdsAdapter(
      new XAdsService(logger, api as unknown as XAdsOAuthService),
      logger,
    );
  });

  const week = { since: '2026-11-01', until: '2026-11-07' };

  it('returns one row per campaign that delivered', async () => {
    api.activity = [
      {
        campaignId: 'c1',
        clicks: 10,
        day: '2026-11-02',
        entity: 'CAMPAIGN',
        id: 'c1',
        impressions: 1000,
        saleMicro: 40_000_000,
        spendMicro: 15_000_000,
      },
      {
        campaignId: 'c1',
        clicks: 10,
        day: '2026-11-07',
        entity: 'CAMPAIGN',
        id: 'c1',
        impressions: 1000,
        spendMicro: 5_000_000,
      },
      {
        campaignId: 'c2',
        day: '2026-11-03',
        entity: 'CAMPAIGN',
        id: 'c2',
        impressions: 500,
      },
      // A change event without delivery, and delivery outside the range.
      { campaignId: 'c3', day: '2026-11-03', entity: 'CAMPAIGN', id: 'c3' },
      {
        campaignId: 'c4',
        day: '2026-11-08',
        entity: 'CAMPAIGN',
        id: 'c4',
        impressions: 900,
      },
    ];

    const results = await adapter.listEntityResults(ctx, {
      level: 'campaign',
      timeRange: week,
    });

    expect(results.map((row) => row.entityId)).toEqual(['c1', 'c2']);
    expect(results[0].insights).toEqual({
      clicks: 20,
      conversions: 1,
      cpa: 20,
      cpc: 1,
      cpm: 10,
      ctr: 1,
      dateStart: '2026-11-01',
      dateStop: '2026-11-07',
      impressions: 2000,
      platform: 'x',
      revenue: 40,
      roas: 2,
      spend: 20,
    });
  });

  it('reads only the line items of the campaign', async () => {
    api.activity = ['c1', 'c2'].map((campaignId) => ({
      campaignId,
      day: '2026-11-02',
      entity: 'LINE_ITEM',
      id: `line-of-${campaignId}`,
      impressions: 100,
    }));

    const results = await adapter.listEntityResults(ctx, {
      level: 'adset',
      parentId: 'c2',
      timeRange: week,
    });

    expect(results.map((row) => row.entityId)).toEqual(['line-of-c2']);
  });

  it('reads only the promoted posts of the line item', async () => {
    api.activity = ['l1', 'l2'].map((lineItemId) => ({
      campaignId: 'c1',
      day: '2026-11-02',
      entity: 'PROMOTED_TWEET',
      id: `post-of-${lineItemId}`,
      impressions: 100,
      lineItemId,
    }));

    const results = await adapter.listEntityResults(ctx, {
      level: 'ad',
      parentId: 'l1',
      timeRange: week,
    });

    expect(results.map((row) => row.entityId)).toEqual(['post-of-l1']);
  });

  it('asks for no statistics when nothing was active', async () => {
    expect(
      await adapter.listEntityResults(ctx, {
        level: 'campaign',
        timeRange: week,
      }),
    ).toEqual([]);
    expect(api.requests.map((request) => request.path)).toEqual([
      ACTIVE_ENTITIES_PATH,
    ]);
  });

  it('asks for many campaigns together, not one at a time', async () => {
    api.activity = Array.from({ length: 20 }, (_, index) => ({
      campaignId: `c${index}`,
      day: '2026-11-02',
      entity: 'CAMPAIGN',
      id: `c${index}`,
      impressions: 100,
    }));

    const results = await adapter.listEntityResults(ctx, {
      level: 'campaign',
      timeRange: week,
    });

    expect(results).toHaveLength(20);
    // One activity read, then three placements by two metric groups.
    expect(api.requests).toHaveLength(7);
  });

  it('finds activity on both sides of the 90 day limit', async () => {
    api.activity = ['2026-07-02', '2026-10-28'].map((day, index) => ({
      campaignId: `c${index}`,
      day,
      entity: 'CAMPAIGN',
      id: `c${index}`,
      impressions: 100,
    }));
    const service = new XAdsService(
      createMockLogger(),
      api as unknown as XAdsOAuthService,
    );

    expect(
      await service.listActiveEntityIds(
        { accessToken: 'token', accessTokenSecret: 'secret' },
        'account-1',
        {
          endDate: '2026-11-01',
          entity: 'CAMPAIGN',
          startDate: '2026-07-01',
        },
      ),
    ).toEqual(['c0', 'c1']);
  });
});
