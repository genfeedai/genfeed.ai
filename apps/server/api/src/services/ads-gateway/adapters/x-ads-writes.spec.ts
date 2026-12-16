import { XAdsAdapter } from '@api/services/ads-gateway/adapters/x-ads.adapter';
import { XAdsService } from '@api/services/integrations/x-ads/services/x-ads.service';
import type { XAdsOAuthService } from '@api/services/integrations/x-ads/services/x-ads-oauth.service';
import type { AdsAdapterContext } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import { beforeEach, describe, expect, it } from 'vitest';

type Row = Record<string, unknown>;

const ctx: AdsAdapterContext = {
  accessToken: 'token',
  accessTokenSecret: 'secret',
  adAccountId: 'account-1',
  credentialId: 'credential-1',
  organizationId: 'organization-1',
};

/** Keeps what it is sent and answers the way X does, `null` for an unset field. */
class FakeXAdsApi {
  readonly campaigns: Row[] = [];
  readonly fundingInstruments: Row[] = [];
  readonly lineItems: Row[] = [];

  createAdsClient() {
    return {
      get: async () => ({ data: this.fundingInstruments, next_cursor: null }),
      post: async (
        path: string,
        _body: undefined,
        { query }: { query: Record<string, string> },
      ) => {
        const rows = path.endsWith('/campaigns')
          ? this.campaigns
          : this.lineItems;
        const budget = (name: string) =>
          query[name] === undefined ? null : Number(query[name]);
        const row: Row = {
          ...query,
          created_at: '2026-11-01T00:00:00Z',
          daily_budget_amount_local_micro: budget(
            'daily_budget_amount_local_micro',
          ),
          id: `created-${rows.length + 1}`,
          total_budget_amount_local_micro: budget(
            'total_budget_amount_local_micro',
          ),
          updated_at: '2026-11-01T00:00:00Z',
        };
        rows.push(row);
        return { data: row };
      },
    };
  }
}

/** X reports whether an instrument can pay, and no entity status. */
function fundingInstrument(id: string, isAbleToFund: boolean): Row {
  return {
    able_to_fund: isAbleToFund,
    currency: 'USD',
    id,
    reasons_not_able_to_fund: isAbleToFund ? [] : ['EXPIRED'],
    type: 'CREDIT_CARD',
  };
}

describe('X Ads writes', () => {
  let api: FakeXAdsApi;
  let adapter: XAdsAdapter;

  beforeEach(() => {
    api = new FakeXAdsApi();
    const logger = createMockLogger();
    adapter = new XAdsAdapter(
      new XAdsService(logger, api as unknown as XAdsOAuthService),
      logger,
    );
  });

  it('funds a campaign from the instrument that can pay', async () => {
    api.fundingInstruments.push(
      fundingInstrument('expired', false),
      fundingInstrument('working', true),
    );

    await adapter.createCampaign(ctx, {
      dailyBudget: 12.5,
      name: 'Launch',
      objective: 'ENGAGEMENTS',
    });

    expect(api.campaigns).toEqual([
      expect.objectContaining({
        daily_budget_amount_local_micro: 12_500_000,
        entity_status: 'PAUSED',
        funding_instrument_id: 'working',
      }),
    ]);
  });

  it('creates no campaign when no instrument can pay', async () => {
    api.fundingInstruments.push(fundingInstrument('expired', false));

    await expect(
      adapter.createCampaign(ctx, {
        name: 'Launch',
        objective: 'ENGAGEMENTS',
      }),
    ).rejects.toThrow('no funding instrument able to pay');
    expect(api.campaigns).toEqual([]);
  });

  it('keeps the lifetime budget of a new ad group', async () => {
    const adSet = await adapter.createAdSet(ctx, {
      campaignId: 'campaign-1',
      lifetimeBudget: 37.5,
      name: 'Readers',
      targeting: {},
    });

    expect(api.lineItems).toEqual([
      expect.objectContaining({
        entity_status: 'PAUSED',
        total_budget_amount_local_micro: 37_500_000,
      }),
    ]);
    expect(adSet).toMatchObject({ lifetimeBudget: 37.5, status: 'PAUSED' });
  });
});
