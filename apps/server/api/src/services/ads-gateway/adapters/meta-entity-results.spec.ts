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
});
