import { NotFoundException } from '@api/exceptions/not-found.exception';
import { LinkedInAdsAdapter } from '@api/services/ads-gateway/adapters/linkedin-ads.adapter';
import type {
  LinkedInAdsCampaignDraft,
  LinkedInAdsCampaignGroup,
  LinkedInAdsCampaignGroupChanges,
  LinkedInAdsCampaignGroupDraft,
  LinkedInAdsTextAdDraft,
} from '@api/services/integrations/linkedin-ads/interfaces/linkedin-ads.interface';
import type { LinkedInAdsService } from '@api/services/integrations/linkedin-ads/services/linkedin-ads.service';
import type {
  AdsAdapterContext,
  CreateAdInput,
  CreateAdSetInput,
} from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import { BadRequestException } from '@nestjs/common';

vi.unmock('axios');

const ctx: AdsAdapterContext = {
  accessToken: 'token-a',
  adAccountId: '7',
  credentialId: 'credential-a',
  organizationId: 'org-a',
};

const targeting = {
  include: {
    and: [
      {
        or: {
          'urn:li:adTargetingFacet:interfaceLocales': ['urn:li:locale:en_US'],
        },
      },
      { or: { 'urn:li:adTargetingFacet:locations': ['urn:li:geo:103644278'] } },
    ],
  },
};

const adSetInput: CreateAdSetInput = {
  campaignId: '1',
  dailyBudget: 25,
  name: 'Engineers',
  targeting,
};

const adInput: CreateAdInput = {
  adSetId: '11',
  creative: { body: 'Body', linkUrl: 'https://example.com', title: 'Title' },
  name: 'Ad one',
};

/** A LinkedIn that keeps what was written; each token opens one account. */
function createAdapter(
  group: Partial<LinkedInAdsCampaignGroup> = {},
  refuseEdit: () => void = () => undefined,
) {
  const groups: LinkedInAdsCampaignGroup[] = [
    {
      id: '1',
      name: 'Launch',
      objective: 'WEBSITE_VISIT',
      status: 'DRAFT',
      ...group,
    },
  ];
  const campaigns: LinkedInAdsCampaignDraft[] = [];
  const textAds: LinkedInAdsTextAdDraft[] = [];
  const patches: LinkedInAdsCampaignGroupChanges[] = [];
  const open = (token: string, accountId: string) => {
    if (token !== ctx.accessToken || accountId !== ctx.adAccountId) {
      throw new Error('forbidden');
    }
  };
  const service = {
    createCampaignDraft: async (
      token: string,
      accountId: string,
      draft: LinkedInAdsCampaignDraft,
    ) => {
      open(token, accountId);
      campaigns.push(draft);
      return '11';
    },
    createCampaignGroupDraft: async (
      token: string,
      accountId: string,
      { name, objective }: LinkedInAdsCampaignGroupDraft,
    ) => {
      open(token, accountId);
      groups.push({ id: '2', name, objective, status: 'DRAFT' });
      return '2';
    },
    createTextAdDraft: async (
      token: string,
      accountId: string,
      draft: LinkedInAdsTextAdDraft,
    ) => {
      open(token, accountId);
      textAds.push(draft);
      return '101';
    },
    getAdAccounts: async () => [
      { currency: 'USD', id: '8', name: 'Other', status: 'ACTIVE' },
      { currency: 'EUR', id: '7', name: 'Main', status: 'ACTIVE' },
    ],
    listCampaignGroups: async (token: string, accountId: string) => {
      open(token, accountId);
      return groups;
    },
    updateCampaignGroup: async (
      token: string,
      accountId: string,
      _id: string,
      changes: LinkedInAdsCampaignGroupChanges,
    ) => {
      open(token, accountId);
      refuseEdit();
      patches.push(changes);
    },
  } as unknown as LinkedInAdsService;

  return {
    adapter: new LinkedInAdsAdapter(service, createMockLogger()),
    campaigns,
    groups,
    patches,
    textAds,
  };
}

describe('LinkedInAdsAdapter writes', () => {
  it('creates a campaign that is a draft', async () => {
    const { adapter, groups } = createAdapter();

    const campaign = await adapter.createCampaign(ctx, {
      name: 'New',
      objective: 'WEBSITE_VISIT',
      status: 'PAUSED',
    });

    expect(campaign).toMatchObject({ id: '2', name: 'New', status: 'DRAFT' });
    expect(groups.at(-1)).toEqual({
      id: '2',
      name: 'New',
      objective: 'WEBSITE_VISIT',
      status: 'DRAFT',
    });
  });

  it.each([
    { status: 'ACTIVE' },
    { status: 'paused' },
    { dailyBudget: 10 },
    { lifetimeBudget: 10 },
  ])('creates no campaign for %o', async (extra) => {
    const { adapter, groups } = createAdapter();

    await expect(
      adapter.createCampaign(ctx, {
        name: 'New',
        objective: 'WEBSITE_VISIT',
        ...extra,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(groups).toHaveLength(1);
  });

  it('pauses a live campaign and leaves a draft a draft', async () => {
    const live = createAdapter({ status: 'ACTIVE' });
    const draft = createAdapter();

    const paused = await live.adapter.updateCampaign(ctx, '1', {
      status: 'PAUSED',
    });
    const untouched = await draft.adapter.updateCampaign(ctx, '1', {
      status: 'PAUSED',
    });

    expect(paused.status).toBe('PAUSED');
    expect(live.patches).toEqual([{ status: 'PAUSED' }]);
    expect(untouched.status).toBe('DRAFT');
    expect(draft.patches).toEqual([]);
  });

  it('changes a budget in the currency of the account', async () => {
    const { adapter, patches } = createAdapter({ totalBudget: 500 });

    const campaign = await adapter.updateCampaign(ctx, '1', {
      lifetimeBudget: 750,
      name: 'Renamed',
    });

    expect(campaign).toMatchObject({
      lifetimeBudget: 750,
      name: 'Renamed',
      status: 'DRAFT',
    });
    expect(patches).toEqual([
      {
        budget: { amount: 750, currency: 'EUR', type: 'totalBudget' },
        name: 'Renamed',
      },
    ]);
  });

  it('changes the budget of a live campaign and leaves it running', async () => {
    const { adapter, patches } = createAdapter({
      status: 'ACTIVE',
      totalBudget: 500,
    });

    const campaign = await adapter.updateCampaign(ctx, '1', {
      lifetimeBudget: 750,
    });

    expect(campaign).toMatchObject({ lifetimeBudget: 750, status: 'ACTIVE' });
    expect(patches).toEqual([
      { budget: { amount: 750, currency: 'EUR', type: 'totalBudget' } },
    ]);
  });

  it('passes on the reason when LinkedIn refuses an edit', async () => {
    const { adapter } = createAdapter({ totalBudget: 500 }, () => {
      throw Object.assign(new Error('Request failed'), {
        isAxiosError: true,
        response: {
          data: { message: 'totalBudget is below the amount spent' },
          status: 422,
        },
      });
    });

    await expect(
      adapter.updateCampaign(ctx, '1', { lifetimeBudget: 10 }),
    ).rejects.toMatchObject({
      response: {
        detail:
          'LinkedIn refused this change: totalBudget is below the amount spent',
      },
      status: 400,
    });
  });

  it.each([
    { status: 'ACTIVE' },
    { dailyBudget: 10 },
    { lifetimeBudget: 0 },
    { dailyBudget: 10, lifetimeBudget: 10 },
  ])('changes nothing for %o', async (input) => {
    const { adapter, patches } = createAdapter({ totalBudget: 500 });

    await expect(
      adapter.updateCampaign(ctx, '1', input),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(patches).toEqual([]);
  });

  it('does not edit a campaign the account does not have', async () => {
    const { adapter, patches } = createAdapter();

    await expect(
      adapter.updateCampaign(ctx, '99', { name: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(patches).toEqual([]);
  });

  it('creates an ad set from the campaign, the account and the targeting', async () => {
    const { adapter, campaigns } = createAdapter();

    const adSet = await adapter.createAdSet(ctx, {
      ...adSetInput,
      dailyBudget: undefined,
      endTime: '2026-12-01T00:00:00.000Z',
      lifetimeBudget: 900,
      startTime: '2026-11-01T00:00:00.000Z',
    });

    expect(adSet).toEqual({
      campaignId: '1',
      dailyBudget: undefined,
      endDate: '2026-12-01T00:00:00.000Z',
      id: '11',
      lifetimeBudget: 900,
      name: 'Engineers',
      optimizationGoal: undefined,
      platform: 'linkedin',
      startDate: '2026-11-01T00:00:00.000Z',
      status: 'DRAFT',
      targeting,
    });
    expect(campaigns).toEqual([
      {
        budget: { amount: 900, currency: 'EUR', type: 'totalBudget' },
        campaignGroupId: '1',
        endAt: Date.UTC(2026, 11, 1),
        locale: { country: 'US', language: 'en' },
        name: 'Engineers',
        objective: 'WEBSITE_VISIT',
        startAt: Date.UTC(2026, 10, 1),
        targeting,
      },
    ]);
  });

  it.each<[string, Partial<CreateAdSetInput>]>([
    ['no budget', { dailyBudget: undefined }],
    ['a zero budget', { dailyBudget: 0 }],
    ['two budgets', { lifetimeBudget: 10 }],
    [
      'a lifetime budget without an end',
      { dailyBudget: undefined, lifetimeBudget: 10 },
    ],
    [
      'an end before the start',
      {
        endTime: '2026-11-01T00:00:00.000Z',
        startTime: '2026-12-01T00:00:00.000Z',
      },
    ],
    ['a time that is not one', { startTime: 'soon' }],
    ['targeting without a language', { targeting: {} }],
    ['an optimization goal', { optimizationGoal: 'MAX_CLICK' }],
    ['a billing event', { billingEvent: 'CPM' }],
  ])('creates no ad set with %s', async (_case, extra) => {
    const { adapter, campaigns } = createAdapter();

    await expect(
      adapter.createAdSet(ctx, { ...adSetInput, ...extra }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(campaigns).toEqual([]);
  });

  it('creates a text ad that is a draft', async () => {
    const { adapter, textAds } = createAdapter();

    const ad = await adapter.createAd(ctx, adInput);

    expect(ad).toEqual({
      adSetId: '11',
      creative: {
        body: 'Body',
        linkUrl: 'https://example.com',
        title: 'Title',
      },
      id: '101',
      name: 'Ad one',
      platform: 'linkedin',
      status: 'DRAFT',
    });
    expect(textAds).toEqual([
      {
        campaignId: '11',
        description: 'Body',
        headline: 'Title',
        landingPage: 'https://example.com',
        name: 'Ad one',
      },
    ]);
  });

  it.each([
    { title: undefined },
    { body: undefined },
    { linkUrl: '' },
    { imageHash: 'hash' },
    { videoId: '5' },
    { callToAction: 'LEARN_MORE' },
  ])('creates no ad with %o', async (extra) => {
    const { adapter, textAds } = createAdapter();

    await expect(
      adapter.createAd(ctx, {
        ...adInput,
        creative: { ...adInput.creative, ...extra },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(textAds).toEqual([]);
  });

  it("does not write to another organization's ad account", async () => {
    const { adapter, campaigns, groups, textAds } = createAdapter();
    const other = { ...ctx, accessToken: 'token-b', organizationId: 'org-b' };

    await expect(
      adapter.createCampaign(other, { name: 'New', objective: 'X' }),
    ).rejects.toThrow('forbidden');
    await expect(adapter.createAdSet(other, adSetInput)).rejects.toThrow(
      'forbidden',
    );
    await expect(adapter.createAd(other, adInput)).rejects.toThrow('forbidden');
    expect([groups.length, campaigns.length, textAds.length]).toEqual([
      1, 0, 0,
    ]);
  });
});
