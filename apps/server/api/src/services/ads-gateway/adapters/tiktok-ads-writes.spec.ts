import { TikTokAdsAdapter } from '@api/services/ads-gateway/adapters/tiktok-ads.adapter';
import { TikTokAdsService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads.service';
import type { TikTokAdsOAuthService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads-oauth.service';
import { axiosResponse } from '@api-test/helpers/axios-response';
import type { AdsAdapterContext } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { BadRequestException } from '@nestjs/common';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const context: AdsAdapterContext = {
  accessToken: 'access-token',
  adAccountId: 'advertiser-1',
  credentialId: 'credential-1',
  organizationId: 'org-1',
};

/** Like TikTok: new items run unless DISABLE is sent, and unknown fields are ignored. */
function createTikTok(campaigns: Row[] = []) {
  const ads: Row[] = [];
  const adGroups: Row[] = [];
  const reply = (data: unknown) =>
    of(axiosResponse({ code: 0, data, message: 'OK', request_id: 'r-1' }));
  const reject = (message: string) =>
    of(axiosResponse({ code: 40002, data: {}, message, request_id: 'r-1' }));

  const create = (table: Row[], idField: string, body: Row) => {
    const id = `${idField}-${table.length + 1}`;
    table.push({ operation_status: 'ENABLE', ...body, [idField]: id });
    return id;
  };

  const post = (url: string, body: Row) => {
    const path = url.replace(/^.*\/open_api\/v1\.3\/|\/$/g, '');

    if (path === 'campaign/create')
      return reply({ campaign_id: create(campaigns, 'campaign_id', body) });
    if (path === 'adgroup/create')
      return reply({ adgroup_id: create(adGroups, 'adgroup_id', body) });
    if (path === 'ad/create') {
      if (!Array.isArray(body.creatives)) return reject('creatives: required');
      const creatives = body.creatives as Row[];
      return reply({
        ad_ids: creatives.map((creative) =>
          create(ads, 'ad_id', { adgroup_id: body.adgroup_id, ...creative }),
        ),
      });
    }

    const ids = (body.campaign_ids ?? [body.campaign_id]) as string[];
    const targets = campaigns.filter((row) =>
      ids.includes(String(row.campaign_id)),
    );
    if (path === 'campaign/status/update') {
      if (!body.operation_status) return reject('operation_status: required');
      for (const row of targets) row.operation_status = body.operation_status;
      return reply({ campaign_ids: ids });
    }
    if (path === 'campaign/update') {
      if (body.campaign_name === '') return reject('campaign_name: too short');
      for (const row of targets) {
        if (body.campaign_name) row.campaign_name = body.campaign_name;
        if (body.budget !== undefined) row.budget = body.budget;
      }
      return reply({ campaign_id: body.campaign_id });
    }
    return reject(`No permission for ${path}`);
  };

  const get = (_url: string, { params }: { params: Row }) => {
    const { campaign_ids: ids } = JSON.parse(
      String(params.filtering ?? '{}'),
    ) as { campaign_ids?: string[] };
    const list = campaigns.filter(
      (row) => !ids || ids.includes(String(row.campaign_id)),
    );
    return reply({ list, page_info: { total_page: 1 } });
  };

  const adapter = new TikTokAdsAdapter(
    new TikTokAdsService(
      { get, post } as unknown as HttpService,
      createMockLogger(),
    ),
    {} as TikTokAdsOAuthService,
  );
  return { adapter, adGroups, ads, campaigns };
}

/** Lets the service's delay between requests pass without waiting for it. */
async function run<T>(request: Promise<T>): Promise<T> {
  const settled = request.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.runAllTimersAsync();
  const result = await settled;
  if ('error' in result) throw result.error;
  return result.value;
}

function runningCampaign(values: Row = {}): Row {
  return {
    budget: 50,
    budget_mode: 'BUDGET_MODE_DAY',
    campaign_id: 'campaign-1',
    campaign_name: 'Original',
    operation_status: 'ENABLE',
    ...values,
  };
}

describe('TikTok ads writes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('new items are paused', () => {
    it('creates a campaign paused', async () => {
      const { adapter, campaigns } = createTikTok();
      const created = await run(
        adapter.createCampaign(context, { name: 'New', objective: 'TRAFFIC' }),
      );
      expect(campaigns[0].operation_status).toBe('DISABLE');
      expect(created.status).toBe('DISABLE');
    });

    it('creates an ad group paused', async () => {
      const { adapter, adGroups } = createTikTok();
      await run(
        adapter.createAdSet(context, {
          campaignId: 'campaign-1',
          dailyBudget: 20,
          name: 'New',
          targeting: {},
        }),
      );
      expect(adGroups[0].operation_status).toBe('DISABLE');
    });

    it('keeps the ad group paused and its budget whatever the targeting says', async () => {
      vi.setSystemTime(new Date('2026-12-01T08:30:00Z'));
      const { adapter, adGroups } = createTikTok();
      await run(
        adapter.createAdSet(context, {
          campaignId: 'campaign-1',
          dailyBudget: 20,
          name: 'New',
          targeting: {
            budget: 9000,
            location_ids: ['2921044'],
            operation_status: 'ENABLE',
          },
        }),
      );
      expect(adGroups[0]).toMatchObject({
        budget: 20,
        location_ids: ['2921044'],
        operation_status: 'DISABLE',
        schedule_start_time: '2026-12-01 08:30:00',
        schedule_type: 'SCHEDULE_FROM_NOW',
      });
    });

    it('creates an ad paused, with its creative', async () => {
      const { adapter, ads } = createTikTok();
      const created = await run(
        adapter.createAd(context, {
          adSetId: 'adgroup-1',
          creative: {
            body: 'Text',
            callToAction: 'SHOP_NOW',
            linkUrl: 'https://example.com',
            videoId: 'video-1',
          },
          name: 'New',
        }),
      );
      expect(ads).toEqual([
        {
          ad_format: 'SINGLE_VIDEO',
          ad_id: created.id,
          ad_name: 'New',
          ad_text: 'Text',
          adgroup_id: 'adgroup-1',
          call_to_action: 'SHOP_NOW',
          landing_page_url: 'https://example.com',
          operation_status: 'DISABLE',
          video_id: 'video-1',
        },
      ]);
    });
  });

  describe('budgets', () => {
    it.each([
      [{ dailyBudget: 25.5 }, 'BUDGET_MODE_DAY', 25.5],
      [{ lifetimeBudget: 300 }, 'BUDGET_MODE_TOTAL', 300],
      [{}, 'BUDGET_MODE_INFINITE', undefined],
    ])('creates a campaign with budget %j', async (budget, mode, amount) => {
      const { adapter, campaigns } = createTikTok();
      await run(
        adapter.createCampaign(context, {
          ...budget,
          name: 'New',
          objective: 'TRAFFIC',
        }),
      );
      expect(campaigns[0].budget_mode).toBe(mode);
      expect(campaigns[0].budget).toBe(amount);
    });

    it.each([
      [{ dailyBudget: 25.5 }, 'BUDGET_MODE_DAY', 25.5],
      [{ lifetimeBudget: 300 }, 'BUDGET_MODE_TOTAL', 300],
    ])('creates an ad group with budget %j', async (budget, mode, amount) => {
      const { adapter, adGroups } = createTikTok();
      const created = await run(
        adapter.createAdSet(context, {
          ...budget,
          campaignId: 'campaign-1',
          endTime: '2026-12-31T22:00:00+02:00',
          name: 'New',
          targeting: {},
        }),
      );
      expect(adGroups[0].schedule_type).toBe('SCHEDULE_START_END');
      expect(adGroups[0].schedule_end_time).toBe('2026-12-31 20:00:00');
      expect(adGroups[0].budget_mode).toBe(mode);
      expect(adGroups[0].budget).toBe(amount);
      expect(created).toMatchObject(budget);
    });

    it('refuses a daily and a lifetime budget together', async () => {
      const { adapter, adGroups, campaigns } = createTikTok();
      const budget = { dailyBudget: 10, lifetimeBudget: 300 };
      await expect(
        run(
          adapter.createCampaign(context, {
            ...budget,
            name: 'New',
            objective: 'TRAFFIC',
          }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        run(
          adapter.createAdSet(context, {
            ...budget,
            campaignId: 'campaign-1',
            name: 'New',
            targeting: {},
          }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect([...campaigns, ...adGroups]).toEqual([]);
    });

    it.each([
      {},
      { dailyBudget: 0 },
      { lifetimeBudget: 300 },
      { dailyBudget: 10, startTime: 'tomorrow' },
    ])('refuses an ad group with only %j', async (input) => {
      const { adapter, adGroups } = createTikTok();
      await expect(
        run(
          adapter.createAdSet(context, {
            ...input,
            campaignId: 'campaign-1',
            name: 'New',
            targeting: {},
          }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(adGroups).toEqual([]);
    });
  });

  describe('campaign changes', () => {
    it('pauses a running campaign', async () => {
      const { adapter, campaigns } = createTikTok([runningCampaign()]);
      await run(
        adapter.updateCampaign(context, 'campaign-1', { status: 'PAUSED' }),
      );
      expect(campaigns).toEqual([
        runningCampaign({ operation_status: 'DISABLE' }),
      ]);
    });

    it('changes only the name, and leaves a running campaign running', async () => {
      const { adapter, campaigns } = createTikTok([runningCampaign()]);
      await run(
        adapter.updateCampaign(context, 'campaign-1', { name: 'Renamed' }),
      );
      expect(campaigns).toEqual([
        runningCampaign({ campaign_name: 'Renamed' }),
      ]);
    });

    it('changes only the budget, in the account currency', async () => {
      const { adapter, campaigns } = createTikTok([runningCampaign()]);
      await run(
        adapter.updateCampaign(context, 'campaign-1', { dailyBudget: 60 }),
      );
      expect(campaigns).toEqual([runningCampaign({ budget: 60 })]);
    });

    it.each([
      ['BUDGET_MODE_TOTAL', { dailyBudget: 60 }],
      ['BUDGET_MODE_DAY', { lifetimeBudget: 60 }],
      ['BUDGET_MODE_INFINITE', { dailyBudget: 60 }],
      ['BUDGET_MODE_DAY', { dailyBudget: 60, lifetimeBudget: 60 }],
    ])('changes nothing when a %s campaign gets %j', async (mode, input) => {
      const campaign = runningCampaign({ budget_mode: mode });
      const { adapter, campaigns } = createTikTok([{ ...campaign }]);
      await expect(
        run(
          adapter.updateCampaign(context, 'campaign-1', {
            ...input,
            status: 'PAUSED',
          }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(campaigns).toEqual([campaign]);
    });
  });
});
