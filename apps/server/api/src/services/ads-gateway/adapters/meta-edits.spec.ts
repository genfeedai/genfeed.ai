import { MetaAdsService } from '@api/services/integrations/meta-ads/services/meta-ads.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { BadRequestException } from '@nestjs/common';
import { of } from 'rxjs';
import { MetaAdsAdapter } from './meta-ads.adapter';

const ctx = {
  accessToken: 'token',
  adAccountId: 'act_1',
  credentialId: 'credential',
  organizationId: 'org',
};
function fixture(currency = 'USD') {
  const rows: Record<string, Record<string, unknown>> = {
    '1': {
      objective: 'OUTCOME_TRAFFIC',
      daily_budget: '125',
      stop_time: '2027-01-01',
    },
    '2': {
      campaign_id: '1',
      targeting: { age_min: 21 },
      lifetime_budget: '75',
    },
    '3': { adset_id: '2', creative: { id: '4', body: 'Original' } },
  };
  const writes: Record<string, unknown>[] = [];
  const http = {
    get(url: string) {
      const id = url.split('/').at(-1) ?? '';
      return of({
        data: id.startsWith('act_')
          ? { currency }
          : {
              account_id: '1',
              id,
              name: 'Original',
              status: 'ACTIVE',
              ...rows[id],
            },
      });
    },
    post(
      url: string,
      _body: unknown,
      { params }: { params: Record<string, unknown> },
    ) {
      writes.push(params);
      Object.assign(rows[url.split('/').at(-1) ?? ''], params);
      return of({ data: { success: true } });
    },
  };
  return {
    writes,
    adapter: new MetaAdsAdapter(
      new MetaAdsService(http as unknown as HttpService, createMockLogger()),
    ),
  };
}
describe('Meta edits', () => {
  it('returns the saved campaign including unchanged fields', async () => {
    const { adapter, writes } = fixture();
    expect(
      await adapter.updateCampaign(ctx, '1', { name: 'New' }),
    ).toMatchObject({
      id: '1',
      status: 'ACTIVE',
      name: 'New',
      dailyBudget: 1.25,
      objective: 'OUTCOME_TRAFFIC',
      endDate: '2027-01-01',
    });
    expect(writes[0]).not.toHaveProperty('status');
  });
  it('edits the ad set and preserves its targeting and whole-unit currency', async () => {
    const { adapter, writes } = fixture('JPY');
    const endTime = '2027-01-01T00:00:00Z';
    expect(
      await adapter.updateAdSet(ctx, '2', {
        lifetimeBudget: 99,
        endTime,
        status: 'PAUSED',
      }),
    ).toMatchObject({
      campaignId: '1',
      targeting: { age_min: 21 },
      status: 'PAUSED',
      endDate: endTime,
      lifetimeBudget: 99,
    });
    expect(writes[0]).toMatchObject({ lifetime_budget: 99, end_time: endTime });
  });
  it('round-trips the campaign budget in account currency', async () => {
    const { adapter, writes } = fixture();
    expect(
      await adapter.updateCampaign(ctx, '1', { dailyBudget: 1.23 }),
    ).toMatchObject({ dailyBudget: 1.23, status: 'ACTIVE' });
    expect(writes[0].daily_budget).toBe(123);
  });
  it('returns the saved ad with the original creative', async () => {
    const { adapter } = fixture();
    expect(
      await adapter.updateAd(ctx, '3', { name: 'Changed', status: 'PAUSED' }),
    ).toMatchObject({
      adSetId: '2',
      status: 'PAUSED',
      name: 'Changed',
      creative: { body: 'Original' },
    });
  });
  it('rejects a wrong account, wrong level, invalid budgets and activation before a write', async () => {
    const { adapter, writes } = fixture();
    await expect(
      adapter.updateAd({ ...ctx, adAccountId: 'act_9' }, '3', {
        status: 'PAUSED',
      }),
    ).rejects.toThrow();
    await expect(
      adapter.updateAd(ctx, '2', { status: 'PAUSED' }),
    ).rejects.toThrow();
    await expect(
      adapter.updateAdSet(ctx, '2', { dailyBudget: 1, lifetimeBudget: 1 }),
    ).rejects.toThrow();
    await expect(
      adapter.updateCampaign(ctx, '1', { dailyBudget: 0 }),
    ).rejects.toThrow();
    for (const edit of ['updateAd', 'updateAdSet', 'updateCampaign'] as const) {
      await expect(
        adapter[edit](ctx, '3', { status: 'ACTIVE' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(writes).toEqual([]);
  });
});
