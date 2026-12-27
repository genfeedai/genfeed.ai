import { MetaAdsService } from '@api/services/integrations/meta-ads/services/meta-ads.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';
import { MetaAdsAdapter } from './meta-ads.adapter';

const ctx = {
  accessToken: 'token',
  adAccountId: 'act_1',
  credentialId: 'credential',
  organizationId: 'org',
};
function fixture() {
  const pages: string[] = [];
  const http = {
    get(url: string, { params }: { params: Record<string, string> }) {
      const after = params.after;
      pages.push(`${url.split('/').slice(-2).join('/')} ${after ?? 'first'}`);
      const paging = after
        ? undefined
        : { next: 'next', cursors: { after: 'page-two' } };
      const id = after ? '9007199254740993' : '1';
      if (url.endsWith('/campaigns'))
        return of({
          data: { data: [{ id, name: id, status: 'ACTIVE' }], paging },
        });
      const row = {
        account_id: '1',
        campaign_id: '2',
        adset_id: '3',
        [`${params.level}_id`]: id,
        impressions: '8',
        clicks: '2',
      };
      return of({
        data: {
          data: [
            row,
            { ...row, account_id: '9' },
            { ...row, impressions: '0', clicks: '0' },
          ],
          paging,
        },
      });
    },
  };
  return {
    pages,
    adapter: new MetaAdsAdapter(
      new MetaAdsService(http as unknown as HttpService, createMockLogger()),
    ),
  };
}
describe('Meta gateway pagination', () => {
  it('includes campaigns past the first Graph page', async () => {
    const { adapter } = fixture();
    expect((await adapter.listCampaigns(ctx)).map((row) => row.id)).toEqual([
      '1',
      '9007199254740993',
    ]);
  });
  it.each([
    ['campaign', undefined],
    ['adset', '2'],
    ['ad', '3'],
  ] as const)(
    'reads delivered %s results under the selected account and parent',
    async (level, parentId) => {
      const { adapter, pages } = fixture();
      const results = await adapter.listEntityResults(ctx, { level, parentId });
      expect(results.map((row) => row.entityId)).toEqual([
        '1',
        '9007199254740993',
      ]);
      expect(results[0].insights).toMatchObject({
        platform: 'meta',
        impressions: 8,
        clicks: 2,
      });
      expect(pages).toEqual(
        ['first', 'page-two'].map(
          (page) => `${parentId ?? ctx.adAccountId}/insights ${page}`,
        ),
      );
    },
  );

  it.each(['campaign', 'adset', 'ad'] as const)(
    'passes on the reach Meta sent per %s, and none when it sent none',
    async (level) => {
      const http = {
        get: (_url: string, { params }: { params: Record<string, string> }) => {
          // Meta only sends the fields it was asked for.
          const reach = params.fields.split(',').includes('reach')
            ? '640'
            : undefined;
          const row = { account_id: '1', clicks: '2', impressions: '900' };
          return of({
            data: {
              data: [
                { ...row, [`${level}_id`]: 'seen', reach },
                { ...row, [`${level}_id`]: 'unknown' },
              ],
            },
          });
        },
      } as unknown as HttpService;
      const adapter = new MetaAdsAdapter(
        new MetaAdsService(http, createMockLogger()),
      );
      const [seen, unknown] = await adapter.listEntityResults(ctx, { level });
      expect(seen.insights.reach).toBe(640);
      expect(unknown.insights).not.toHaveProperty('reach');
    },
  );

  it('reads the results of every ad in the account', async () => {
    const { adapter, pages } = fixture();
    const results = await adapter.listEntityResults(ctx, { level: 'ad' });
    expect(results.map((row) => row.entityId)).toEqual([
      '1',
      '9007199254740993',
    ]);
    expect(pages).toEqual(['act_1/insights first', 'act_1/insights page-two']);
  });
});

describe('Meta account reads', () => {
  function adapterFor(
    answer: (url: string, params: Record<string, string>) => unknown,
  ) {
    const http = {
      get: (url: string, { params }: { params: Record<string, string> }) =>
        of({ data: answer(url, params) }),
    } as unknown as HttpService;
    return new MetaAdsAdapter(new MetaAdsService(http, createMockLogger()));
  }

  it('reads one row per day from every page', async () => {
    const adapter = adapterFor((url, params) => {
      expect(url).toMatch(/\/act_1\/insights$/);
      // Without this Meta answers with one total for the whole range.
      if (Number(params.time_increment) !== 1) return { data: [] };
      const date = params.after ? '2026-03-02' : '2026-03-01';
      return {
        data: [
          {
            clicks: '1',
            date_start: date,
            date_stop: date,
            impressions: '10',
            spend: '2.5',
          },
        ],
        paging: params.after
          ? undefined
          : { cursors: { after: 'page-two' }, next: 'next' },
      };
    });

    const days = await adapter.listDailyResults(ctx, {
      timeRange: { since: '2026-03-01', until: '2026-03-02' },
    });

    expect(
      days.map(({ dateStart, dateStop, spend }) => [
        dateStart,
        dateStop,
        spend,
      ]),
    ).toEqual([
      ['2026-03-01', '2026-03-01', 2.5],
      ['2026-03-02', '2026-03-02', 2.5],
    ]);
  });

  it('keeps ad ids as text and leaves out ads of another account', async () => {
    const adapter = adapterFor((_url, { ids }) =>
      Object.fromEntries(
        String(ids)
          .split(',')
          .map((id) => [
            id,
            {
              account_id: id === '2' ? '9' : '1',
              adset_id: '3',
              id,
              name: `Ad ${id}`,
              status: 'ARCHIVED',
            },
          ]),
      ),
    );

    const one = await adapter.listAdsByIds(ctx, ['9007199254740993']);
    const two = await adapter.listAdsByIds(ctx, ['1', '2']);

    expect(one.map(({ id }) => id)).toEqual(['9007199254740993']);
    expect(two.map(({ id }) => id)).toEqual(['1']);
  });
});
