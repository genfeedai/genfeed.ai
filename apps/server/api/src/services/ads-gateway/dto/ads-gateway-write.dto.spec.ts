import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { AdsGatewayWriteController } from '@api/services/ads-gateway/ads-gateway-write.controller';
import {
  AdsGatewayCreateAdDto,
  AdsGatewayCreateAdSetDto,
  AdsGatewayCreateCampaignDto,
  AdsGatewayUpdateAdDto,
  AdsGatewayUpdateAdSetDto,
  AdsGatewayUpdateCampaignDto,
} from '@api/services/ads-gateway/dto/ads-gateway-write.dto';
import { type ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { MetaLibraryDraftDto } from './meta-library-draft.dto';

const ID = '0b1f1f77-bcf8-4cd7-9943-9011a2b3c4d5';
const context = { adAccountId: 'act_1', credentialId: ID };

const pipe = new ValidationPipe();
const run = (
  metatype: new () => object,
  value: unknown,
): Promise<Record<string, unknown>> =>
  pipe.transform(value, {
    metatype,
    type: 'body',
  } as ArgumentMetadata) as Promise<Record<string, unknown>>;

const refuses = (metatype: new () => object, body: unknown) =>
  expect(run(metatype, body)).rejects.toBeInstanceOf(BadRequestException);

describe('ads gateway write bodies', () => {
  it('binds each handler body to its DTO class', () => {
    const wired: Array<[string, unknown]> = [
      ['createMetaDraft', MetaLibraryDraftDto],
      ['createCampaign', AdsGatewayCreateCampaignDto],
      ['updateCampaign', AdsGatewayUpdateCampaignDto],
      ['updateAdSet', AdsGatewayUpdateAdSetDto],
      ['updateAd', AdsGatewayUpdateAdDto],
      ['createAdSet', AdsGatewayCreateAdSetDto],
      ['createAd', AdsGatewayCreateAdDto],
    ];

    for (const [method, dto] of wired) {
      expect(
        Reflect.getMetadata(
          'design:paramtypes',
          AdsGatewayWriteController.prototype,
          method,
        ) as unknown[],
      ).toContain(dto);
    }
  });

  it('accepts Library IDs only and leaves delivery settings out of drafts', async () => {
    const draft = {
      ...context,
      requestId: ID,
      specialAdCategories: ['NONE'],
      goal: 'TRAFFIC',
      assetIds: [ID],
      name: 'Draft',
      headline: 'Headline',
      body: 'Copy',
      linkUrl: 'https://example.com',
    };
    expect(await run(MetaLibraryDraftDto, draft)).toMatchObject(draft);
    const sales = { goal: 'SALES', pixelId: '111' };
    expect(
      await run(MetaLibraryDraftDto, { ...draft, ...sales }),
    ).toMatchObject(sales);
    const extra = { extraBodies: ['Text 2'], extraHeadlines: ['Headline 2'] };
    expect(
      await run(MetaLibraryDraftDto, { ...draft, ...extra }),
    ).toMatchObject(extra);
    for (const patch of [
      { status: 'ACTIVE' },
      { dailyBudget: 1 },
      { targeting: {} },
      { assetIds: ['https://example.com/file'] },
      { assetIds: [ID, ID] },
      { assetIds: [] },
      { specialAdCategories: undefined },
      { specialAdCategories: [] },
      { specialAdCategories: ['CREDIT'] },
      { requestId: 'invalid' },
      { goal: undefined },
      { goal: 'OUTCOME_SALES' },
      { goal: 'SALES' },
      { goal: 'SALES', pixelId: 'act_1/adspixels' },
      { pixelId: '' },
      { headline: ' ' },
      { extraHeadlines: [] },
      { extraHeadlines: [' '] },
      { extraBodies: ['Same', 'Same'] },
      { extraBodies: Array.from({ length: 10 }, (_, i) => `Text ${i}`) },
    ])
      await refuses(MetaLibraryDraftDto, { ...draft, ...patch });
  });
  it('takes a budget and audience for a draft together or not at all', async () => {
    const delivery = {
      ageMax: 65,
      ageMin: 18,
      countries: ['MT', 'IT'],
      dailyBudget: 12.5,
    };
    const draft = {
      ...context,
      requestId: ID,
      specialAdCategories: ['NONE'],
      goal: 'TRAFFIC',
      assetIds: [ID],
      name: 'Draft',
      headline: 'Headline',
      body: 'Copy',
      linkUrl: 'https://example.com',
    };
    expect(
      await run(MetaLibraryDraftDto, { ...draft, delivery }),
    ).toMatchObject({ delivery });
    for (const patch of [
      { dailyBudget: undefined },
      { dailyBudget: 0 },
      { dailyBudget: '12' },
      { countries: [] },
      { countries: ['Malta'] },
      { countries: ['MT', 'MT'] },
      { ageMin: 12 },
      { ageMax: 66 },
      { ageMin: undefined },
      { status: 'ACTIVE' },
    ])
      await refuses(MetaLibraryDraftDto, {
        ...draft,
        delivery: { ...delivery, ...patch },
      });
  });
  it('refuses ad budgets and invalid end dates', async () => {
    await refuses(AdsGatewayUpdateAdDto, {
      ...context,
      name: 'New',
      dailyBudget: 1,
    });
    await refuses(AdsGatewayUpdateAdSetDto, {
      ...context,
      endTime: '2026-02-31',
    });
  });

  describe('every write', () => {
    it.each([
      ['no credential', { credentialId: undefined }],
      [
        'a credential that is not an entity id',
        { ...context, credentialId: 'x' },
      ],
      ['no ad account', { adAccountId: undefined }],
      [
        'an ad account over 200 characters',
        { ...context, adAccountId: 'a'.repeat(201) },
      ],
    ])('refuses a campaign with %s', async (_label, patch) => {
      await refuses(AdsGatewayCreateCampaignDto, {
        name: 'C',
        objective: 'TRAFFIC',
        ...context,
        ...patch,
      });
    });
  });

  describe('campaign', () => {
    const campaign = { ...context, name: 'C', objective: 'OUTCOME_TRAFFIC' };

    it('keeps the status so the controller can hold it to PAUSED', async () => {
      await expect(
        run(AdsGatewayCreateCampaignDto, { ...campaign, status: 'ACTIVE' }),
      ).resolves.toMatchObject({ status: 'ACTIVE' });
      await expect(
        run(AdsGatewayUpdateCampaignDto, { ...context, status: 'PAUSED' }),
      ).resolves.toMatchObject({ status: 'PAUSED' });
    });

    it.each([
      ['a daily budget that is a string', { dailyBudget: '10' }],
      ['a negative budget', { lifetimeBudget: -1 }],
      ['a budget over one billion', { dailyBudget: 1_000_000_001 }],
      ['no name', { name: undefined }],
      [
        'more than 20 special categories',
        { specialAdCategories: Array.from({ length: 21 }, () => 'c') },
      ],
    ])('refuses a new campaign with %s', async (_label, patch) => {
      await refuses(AdsGatewayCreateCampaignDto, { ...campaign, ...patch });
    });

    it('refuses an update with a budget that is not a number', async () => {
      await refuses(AdsGatewayUpdateCampaignDto, {
        ...context,
        dailyBudget: 'x',
      });
    });
  });

  describe('ad set', () => {
    const adSet = {
      ...context,
      campaignId: '120000000001',
      name: 'S',
      targeting: { ageMin: 18, geoLocations: { countries: ['US'] } },
    };

    it('keeps the targeting the platform adapter reads', async () => {
      const result = await run(AdsGatewayCreateAdSetDto, adSet);

      expect(result.targeting).toEqual(adSet.targeting);
    });

    it.each([
      ['no campaign', { campaignId: undefined }],
      ['targeting that is a string', { targeting: 'x' }],
      ['a start time that is a number', { startTime: 1 }],
    ])('refuses %s', async (_label, patch) => {
      await refuses(AdsGatewayCreateAdSetDto, { ...adSet, ...patch });
    });
  });

  describe('ad', () => {
    const ad = {
      ...context,
      adSetId: '120000000002',
      creative: { body: 'b', linkUrl: 'https://example.com', title: 't' },
      name: 'A',
    };

    it('keeps the creative fields', async () => {
      const result = await run(AdsGatewayCreateAdDto, ad);

      expect(result.creative).toMatchObject(ad.creative);
    });

    it.each([
      ['no creative', { creative: undefined }],
      ['a creative without a link', { creative: { title: 't' } }],
      ['a creative that is a string', { creative: 'x' }],
      ['no ad set', { adSetId: undefined }],
    ])('refuses %s', async (_label, patch) => {
      await refuses(AdsGatewayCreateAdDto, { ...ad, ...patch });
    });
  });

  it('takes the reviewed values of each level, with null for a value that was not set', async () => {
    const adSet = {
      ...context,
      endTime: '2027-01-01T00:00:00Z',
      expected: {
        dailyBudget: null,
        endTime: '2026-12-01T00:00:00+0000',
        lifetimeBudget: 25,
        name: 'Parents',
      },
    };
    await expect(run(AdsGatewayUpdateAdSetDto, adSet)).resolves.toEqual(adSet);

    for (const [dto, expected] of [
      [AdsGatewayUpdateAdSetDto, { endTime: 'soon' }],
      [AdsGatewayUpdateCampaignDto, { dailyBudget: '25' }],
      [AdsGatewayUpdateCampaignDto, { status: 'ACTIVE' }],
      [AdsGatewayUpdateAdDto, { name: 7 }],
      [AdsGatewayUpdateAdDto, 'Parents'],
    ] as const)
      await refuses(dto, { ...context, expected, name: 'Parents' });
  });
});
