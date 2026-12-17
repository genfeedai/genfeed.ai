import { GoogleAdsAdapter } from '@api/services/ads-gateway/adapters/google-ads.adapter';
import { GoogleAdsService } from '@api/services/integrations/google-ads/services/google-ads.service';
import { GoogleAdsAccountsService } from '@api/services/integrations/google-ads/services/google-ads-accounts.service';
import { axiosResponse } from '@api-test/helpers/axios-response';
import type { AdsAdapterContext } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';

type Row = Record<string, unknown>;

const ctx: AdsAdapterContext = {
  accessToken: 'access-token',
  adAccountId: '1234567890',
  credentialId: 'credential-1',
  organizationId: 'org-1',
};

const budgetName = 'customers/1234567890/campaignBudgets/7';

/** One campaign and its budget, changed only by the mutations Google is sent. */
class FakeGoogleAds {
  readonly ads: Row[] = [];
  readonly campaign: Row = {
    advertisingChannelType: 'SEARCH',
    campaignBudget: budgetName,
    id: '1',
    name: 'Search',
    status: 'PAUSED',
  };
  budget: Row | undefined = {
    amountMicros: '10000000',
    period: 'DAILY',
    referenceCount: '1',
    resourceName: budgetName,
  };

  post(url: string, body: { mutateOperations?: Row[] }) {
    if (url.endsWith(':searchStream')) {
      const row = { campaign: this.campaign, campaignBudget: this.budget };
      return of(axiosResponse([{ results: [row] }]));
    }
    const mutateOperationResponses = (body.mutateOperations ?? []).map(
      (operation) => this.apply(operation),
    );
    return of(axiosResponse({ mutateOperationResponses }));
  }

  private apply(operation: Row): Row {
    const budget = operation.campaignBudgetOperation as
      | { update: Row }
      | undefined;
    const campaign = operation.campaignOperation as { update: Row } | undefined;
    const ad = operation.adGroupAdOperation as { create: Row } | undefined;
    if (budget) {
      this.budget = { ...this.budget, ...budget.update };
    }
    if (campaign) {
      Object.assign(this.campaign, campaign.update);
    }
    if (ad) {
      this.ads.push(ad.create);
      return {
        adGroupAdResult: {
          resourceName: 'customers/1234567890/adGroupAds/11~22',
        },
      };
    }
    return {};
  }
}

describe('Google Ads writes', () => {
  let adapter: GoogleAdsAdapter;
  let google: FakeGoogleAds;

  beforeEach(() => {
    google = new FakeGoogleAds();
    const logger = createMockLogger();
    const service = new GoogleAdsService(
      { get: () => 'developer-token' } as never,
      {} as never,
      google as unknown as HttpService,
      logger,
    );
    adapter = new GoogleAdsAdapter(
      service,
      new GoogleAdsAccountsService({} as never, service, logger),
      logger,
    );
  });

  it('changes a daily budget', async () => {
    await adapter.updateCampaign(ctx, '1', { dailyBudget: 12.5 });

    expect(google.budget).toMatchObject({ amountMicros: 12_500_000 });
  });

  it('changes the total of a lifetime budget', async () => {
    google.budget = {
      period: 'CUSTOM_PERIOD',
      referenceCount: '1',
      resourceName: budgetName,
      totalAmountMicros: '300000000',
    };

    const campaign = await adapter.updateCampaign(ctx, '1', {
      lifetimeBudget: 450,
    });

    expect(google.budget).toMatchObject({ totalAmountMicros: 450_000_000 });
    expect(google.budget).not.toHaveProperty('amountMicros');
    expect(campaign.lifetimeBudget).toBe(450);
  });

  it.each([
    ['a daily amount', 'CUSTOM_PERIOD', { dailyBudget: 5 }, 'lifetime budget'],
    ['a lifetime amount', 'DAILY', { lifetimeBudget: 5 }, 'daily budget'],
  ])(
    'refuses %s on a budget of the other type',
    async (_name, period, input, message) => {
      const before = { period, referenceCount: '1', resourceName: budgetName };
      google.budget = before;

      await expect(
        adapter.updateCampaign(ctx, '1', { ...input, name: 'Renamed' }),
      ).rejects.toThrow(message);

      expect(google.budget).toEqual(before);
      expect(google.campaign.name).toBe('Search');
    },
  );

  it('refuses to change a budget other campaigns spend from', async () => {
    google.budget = { ...google.budget, referenceCount: '3' };

    await expect(
      adapter.updateCampaign(ctx, '1', { dailyBudget: 5 }),
    ).rejects.toThrow('shared with other Google Ads campaigns');

    expect(google.budget).toMatchObject({ amountMicros: '10000000' });
  });

  it.each([
    ['both budget types', { dailyBudget: 5, lifetimeBudget: 50 }, 'not both'],
    ['a zero budget', { dailyBudget: 0 }, 'greater than zero'],
  ])('refuses %s', async (_name, input, message) => {
    await expect(adapter.updateCampaign(ctx, '1', input)).rejects.toThrow(
      message,
    );

    expect(google.budget).toMatchObject({ amountMicros: '10000000' });
  });

  it('refuses a budget for a campaign that has none', async () => {
    google.budget = undefined;

    await expect(
      adapter.updateCampaign(ctx, '1', { dailyBudget: 5 }),
    ).rejects.toThrow('returned no budget for this campaign');
  });

  it('returns the id that reads use for a new ad', async () => {
    const ad = await adapter.createAd(ctx, {
      adSetId: '11',
      creative: {
        body: 'Body',
        linkUrl: 'https://example.com',
        title: 'Title',
      },
      name: 'Ad',
    });

    expect(ad).toMatchObject({ adSetId: '11', id: '22', status: 'PAUSED' });
    expect(google.ads).toEqual([expect.objectContaining({ status: 'PAUSED' })]);
  });
});
