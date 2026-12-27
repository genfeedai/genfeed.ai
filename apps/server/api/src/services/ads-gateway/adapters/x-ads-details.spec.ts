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

const PAGE_SIZE = 2;

/** Answers the way X does: one page at a time, `null` for an unset field. */
class FakeXAdsApi {
  readonly rows = new Map<string, Row[]>();
  readonly refused = new Set<string>();
  readonly requests: string[] = [];

  createAdsClient() {
    return {
      get: async (path: string, query: Record<string, string>) => {
        this.requests.push(path);
        if (this.refused.has(path)) {
          throw new Error('X refused the request');
        }

        const tweetIds = query.tweet_ids?.split(',');
        const adIds = query.promoted_tweet_ids?.split(',');
        const rows = (this.rows.get(path) ?? []).filter(
          (row) =>
            (!tweetIds || tweetIds.includes(String(row.id_str))) &&
            (!adIds || adIds.includes(String(row.id))),
        );
        const start = Number(query.cursor ?? 0);
        const end = start + PAGE_SIZE;
        return {
          data: rows.slice(start, end),
          next_cursor: end < rows.length ? String(end) : null,
        };
      },
    };
  }
}

function campaign(overrides: Row = {}): Row {
  return {
    created_at: '2026-11-01T00:00:00Z',
    daily_budget_amount_local_micro: null,
    entity_status: 'PAUSED',
    funding_instrument_id: 'funding-1',
    id: 'campaign-1',
    name: 'Launch',
    total_budget_amount_local_micro: null,
    updated_at: '2026-11-01T00:00:00Z',
    ...overrides,
  };
}

function lineItem(overrides: Row = {}): Row {
  return {
    bid_amount_local_micro: null,
    campaign_id: 'campaign-1',
    daily_budget_amount_local_micro: null,
    end_time: null,
    entity_status: 'PAUSED',
    id: 'line-1',
    name: 'Readers',
    objective: 'ENGAGEMENTS',
    placements: ['ALL_ON_TWITTER'],
    product_type: 'PROMOTED_TWEETS',
    start_time: null,
    total_budget_amount_local_micro: null,
    ...overrides,
  };
}

function promotedTweet(id: string, tweetId: string): Row {
  return {
    approval_status: 'ACCEPTED',
    entity_status: 'ACTIVE',
    id,
    line_item_id: 'line-1',
    tweet_id: tweetId,
  };
}

describe('X Ads reads', () => {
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

  describe('accounts', () => {
    beforeEach(() => {
      api.rows.set('accounts', [
        {
          approval_status: 'ACCEPTED',
          id: 'account-1',
          name: 'Example',
          timezone: 'Europe/Paris',
        },
      ]);
    });

    it('takes the currency from the funding instruments', async () => {
      api.rows.set('accounts/account-1/funding_instruments', [
        { currency: 'EUR', id: 'funding-1', type: 'CREDIT_CARD' },
        { currency: 'EUR', id: 'funding-2', type: 'CREDIT_LINE' },
      ]);

      expect(await adapter.getAdAccounts(ctx)).toEqual([
        {
          currency: 'EUR',
          id: 'account-1',
          name: 'Example',
          platform: 'x',
          status: 'ACCEPTED',
          timezone: 'Europe/Paris',
        },
      ]);
    });

    it('leaves the currency empty when the instruments disagree', async () => {
      api.rows.set('accounts/account-1/funding_instruments', [
        { currency: 'EUR', id: 'funding-1', type: 'CREDIT_CARD' },
        { currency: 'USD', id: 'funding-2', type: 'CREDIT_CARD' },
      ]);

      const [account] = await adapter.getAdAccounts(ctx);

      expect(account.currency).toBe('');
    });

    it('still lists the account when X refuses its funding instruments', async () => {
      api.refused.add('accounts/account-1/funding_instruments');

      const [account] = await adapter.getAdAccounts(ctx);

      expect(account).toMatchObject({ currency: '', id: 'account-1' });
    });
  });

  describe('campaigns', () => {
    it('reports no budget when X has none, and converts the one it has', async () => {
      api.rows.set('accounts/account-1/campaigns', [
        campaign(),
        campaign({
          daily_budget_amount_local_micro: 5_500_000,
          id: 'campaign-2',
          total_budget_amount_local_micro: 90_000_000,
        }),
      ]);

      const [unset, budgeted] = await adapter.listCampaigns(ctx);

      expect(unset.dailyBudget).toBeUndefined();
      expect(unset.lifetimeBudget).toBeUndefined();
      expect(budgeted.dailyBudget).toBe(5.5);
      expect(budgeted.lifetimeBudget).toBe(90);
    });

    it('lists campaigns past the first page', async () => {
      api.rows.set(
        'accounts/account-1/campaigns',
        ['1', '2', '3', '4', '5'].map((id) => campaign({ id })),
      );

      const campaigns = await adapter.listCampaigns(ctx);

      expect(campaigns.map(({ id }) => id)).toEqual(['1', '2', '3', '4', '5']);
    });

    it('shows the id of a campaign that has no name', async () => {
      api.rows.set('accounts/account-1/campaigns', [campaign({ name: null })]);

      const [unnamed] = await adapter.listCampaigns(ctx);

      expect(unnamed.name).toBe('campaign-1');
    });
  });

  describe('ad groups', () => {
    it('returns the total budget and the dates', async () => {
      api.rows.set('accounts/account-1/line_items', [
        lineItem({
          end_time: '2026-12-31T00:00:00Z',
          start_time: '2026-12-01T00:00:00Z',
          total_budget_amount_local_micro: 250_000_000,
        }),
      ]);

      const [adSet] = await adapter.listAdSets(ctx, 'campaign-1');

      expect(adSet).toMatchObject({
        endDate: '2026-12-31T00:00:00Z',
        lifetimeBudget: 250,
        startDate: '2026-12-01T00:00:00Z',
      });
      expect(adSet.dailyBudget).toBeUndefined();
    });

    it('leaves unset budgets and dates out', async () => {
      api.rows.set('accounts/account-1/line_items', [lineItem()]);

      const [adSet] = await adapter.listAdSets(ctx, 'campaign-1');

      expect(adSet.dailyBudget).toBeUndefined();
      expect(adSet.lifetimeBudget).toBeUndefined();
      expect(adSet.startDate).toBeUndefined();
      expect(adSet.endDate).toBeUndefined();
    });
  });

  describe('ads', () => {
    beforeEach(() => {
      api.rows.set('accounts/account-1/promoted_tweets', [
        promotedTweet('ad-1', 'tweet-1'),
        promotedTweet('ad-2', 'tweet-2'),
        promotedTweet('ad-3', 'tweet-3'),
      ]);
      api.rows.set('accounts/account-1/tweets', [
        {
          entities: {
            media: [
              {
                id_str: 'media-1',
                media_url_https: 'https://pbs.example.com/photo.jpg',
                type: 'photo',
              },
            ],
            urls: [{ expanded_url: 'https://example.com/launch' }],
          },
          full_text: 'Read the launch notes',
          id_str: 'tweet-1',
          name: 'Launch post',
        },
        {
          entities: {
            media: [
              {
                id_str: 'media-2',
                media_url_https: 'https://pbs.example.com/poster.jpg',
                type: 'photo',
              },
            ],
            urls: [],
          },
          extended_entities: {
            media: [
              {
                id_str: 'media-2',
                media_url_https: 'https://pbs.example.com/poster.jpg',
                type: 'video',
              },
            ],
          },
          full_text: 'Watch it',
          id_str: 'tweet-2',
          name: null,
        },
      ]);
    });

    it('previews a photo ad with its text, link and image', async () => {
      const [ad] = await adapter.listAds(ctx, 'line-1');

      expect(ad).toMatchObject({
        creative: {
          body: 'Read the launch notes',
          imageUrl: 'https://pbs.example.com/photo.jpg',
          linkUrl: 'https://example.com/launch',
          thumbnailUrl: 'https://pbs.example.com/photo.jpg',
        },
        id: 'ad-1',
        name: 'Launch post',
      });
      expect(ad.creative?.videoId).toBeUndefined();
    });

    it('previews a video ad with its poster, not as an image ad', async () => {
      const [, ad] = await adapter.listAds(ctx, 'line-1');

      expect(ad.creative).toMatchObject({
        body: 'Watch it',
        thumbnailUrl: 'https://pbs.example.com/poster.jpg',
        videoId: 'media-2',
      });
      expect(ad.creative?.imageUrl).toBeUndefined();
      expect(ad.name).toBe('tweet-2');
    });

    it('lists an ad whose post X no longer returns, without a preview', async () => {
      const [, , ad] = await adapter.listAds(ctx, 'line-1');

      expect(ad).toMatchObject({ id: 'ad-3', name: 'tweet-3' });
      expect(ad.creative).toBeUndefined();
    });

    it('still lists the ads when X refuses the posts', async () => {
      api.refused.add('accounts/account-1/tweets');

      const ads = await adapter.listAds(ctx, 'line-1');

      expect(ads.map(({ id }) => id)).toEqual(['ad-1', 'ad-2', 'ad-3']);
      expect(ads.every(({ creative }) => creative === undefined)).toBe(true);
    });

    it('previews only the ads named by id', async () => {
      const ads = await adapter.listAdsByIds(ctx, ['ad-2', 'ad-3']);

      expect(ads.map(({ id }) => id)).toEqual(['ad-2', 'ad-3']);
      expect(ads[0]?.creative?.body).toBe('Watch it');
    });

    it('asks for no posts when the ad group has no ads', async () => {
      api.rows.set('accounts/account-1/promoted_tweets', []);

      expect(await adapter.listAds(ctx, 'line-1')).toEqual([]);
      expect(api.requests).toEqual(['accounts/account-1/promoted_tweets']);
    });
  });
});
