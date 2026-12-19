import { MetaAdsService } from '@api/services/integrations/meta-ads/services/meta-ads.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { MetaAdsAdapter } from './meta-ads.adapter';

const ctx = {
  accessToken: 'token',
  adAccountId: 'act_1',
  credentialId: 'credential',
  organizationId: 'org',
};
function fixture(currency = 'USD', fail?: 'refresh' | 'write' | 'currency') {
  const warnings: string[] = [];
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
      if (
        writes.length &&
        (fail === 'refresh' || (fail === 'currency' && id.startsWith('act_')))
      )
        return throwError(() => new Error('read failed'));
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
      if (fail === 'write')
        return throwError(() => new Error('write rejected'));
      writes.push(params);
      Object.assign(rows[url.split('/').at(-1) ?? ''], params);
      return of({ data: { success: true } });
    },
  };
  return {
    rows,
    writes,
    warnings,
    adapter: new MetaAdsAdapter(
      new MetaAdsService(
        http as unknown as HttpService,
        createMockLogger({ warn: (message: string) => warnings.push(message) }),
      ),
    ),
  };
}
describe('Meta edits', () => {
  it.each([
    ['updateCampaign', '1'],
    ['updateAdSet', '2'],
    ['updateAd', '3'],
  ] as const)(
    'reports an accepted %s even when refresh fails',
    async (method, id) => {
      const { adapter, writes, warnings } = fixture('USD', 'refresh');
      expect(await adapter[method](ctx, id, { status: 'PAUSED' })).toBeNull();
      expect(writes).toMatchObject([{ status: 'PAUSED' }]);
      expect(warnings.join(' ')).toContain('refresh');
    },
  );
  it('also treats post-write currency lookup failures as saved', async () => {
    const { adapter } = fixture('USD', 'currency');
    expect(await adapter.updateCampaign(ctx, '1', { name: 'New' })).toBeNull();
  });
  it('preserves write failures', async () => {
    const { adapter, writes } = fixture('USD', 'write');
    await expect(
      adapter.updateCampaign(ctx, '1', { name: 'New' }),
    ).rejects.toThrow('write rejected');
    expect(writes).toEqual([]);
  });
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
  it('refuses an ad set edit reviewed against an older budget or end date', async () => {
    const { adapter, rows, writes } = fixture();
    Object.assign(rows['2'], { end_time: '2027-02-01T00:00:00+0000' });
    await expect(
      adapter.updateAdSet(ctx, '2', {
        expected: { lifetimeBudget: 0.5 },
        lifetimeBudget: 2,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      adapter.updateAdSet(ctx, '2', {
        endTime: '2027-03-01T00:00:00Z',
        expected: { endTime: null },
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(writes).toEqual([]);
  });
  it('saves an ad set edit whose reviewed values still hold, however Meta writes the date', async () => {
    const { adapter, rows, writes } = fixture();
    Object.assign(rows['2'], { end_time: '2027-02-01T00:00:00+0000' });
    await adapter.updateAdSet(ctx, '2', {
      endTime: '2027-03-01T00:00:00Z',
      expected: { endTime: '2027-02-01T01:00:00+0100', lifetimeBudget: 0.75 },
      lifetimeBudget: 2,
    });
    expect(writes).toMatchObject([
      { end_time: '2027-03-01T00:00:00Z', lifetime_budget: 200 },
    ]);
    expect(writes[0]).not.toHaveProperty('expected');
  });
  it('settles a repeated ad set or ad edit from what Meta already holds', async () => {
    const { adapter, writes } = fixture();
    const budget = { expected: { lifetimeBudget: 0.75 }, lifetimeBudget: 2 };
    const name = { expected: { name: 'Original' }, name: 'New' };
    await adapter.updateAdSet(ctx, '2', budget);
    await adapter.updateAd(ctx, '3', name);
    expect(await adapter.updateAdSet(ctx, '2', budget)).toMatchObject({
      campaignId: '1',
      lifetimeBudget: 2,
    });
    expect(await adapter.updateAd(ctx, '3', name)).toMatchObject({
      adSetId: '2',
      name: 'New',
    });
    expect(writes).toHaveLength(2);
  });
  it('still pauses an item whose reviewed name is already saved', async () => {
    const { adapter, writes } = fixture();
    await adapter.updateAd(ctx, '3', {
      expected: { name: 'Draft' },
      name: 'Original',
      status: 'PAUSED',
    });
    expect(writes).toMatchObject([{ status: 'PAUSED' }]);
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
