import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { MetaAdsController } from '@api/services/integrations/meta-ads/controllers/meta-ads.controller';
import {
  MetaAdsCreateAdDto,
  MetaAdsCreateAdSetDto,
  MetaAdsCreateCampaignDto,
  MetaAdsUpdateAdSetDto,
  MetaAdsUpdateCampaignDto,
  MetaAdsUploadImageDto,
  MetaAdsUploadVideoDto,
} from '@api/services/integrations/meta-ads/dto/meta-ads-write.dto';
import { type ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const account = { adAccountId: 'act_1' };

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

describe('meta ads bodies', () => {
  it('binds each handler body to its DTO class', () => {
    const wired: Array<[object, string, unknown]> = [
      [MetaAdsController.prototype, 'createCampaign', MetaAdsCreateCampaignDto],
      [MetaAdsController.prototype, 'updateCampaign', MetaAdsUpdateCampaignDto],
      [MetaAdsController.prototype, 'createAdSet', MetaAdsCreateAdSetDto],
      [MetaAdsController.prototype, 'updateAdSet', MetaAdsUpdateAdSetDto],
      [MetaAdsController.prototype, 'createAd', MetaAdsCreateAdDto],
      [MetaAdsController.prototype, 'uploadAdImage', MetaAdsUploadImageDto],
      [MetaAdsController.prototype, 'uploadAdVideo', MetaAdsUploadVideoDto],
    ];

    for (const [target, method, dto] of wired) {
      expect(
        Reflect.getMetadata('design:paramtypes', target, method) as unknown[],
      ).toContain(dto);
    }
  });

  describe('campaign', () => {
    const campaign = { ...account, name: 'C', objective: 'OUTCOME_TRAFFIC' };

    it('keeps the status so the controller can hold it to PAUSED', async () => {
      await expect(
        run(MetaAdsCreateCampaignDto, { ...campaign, status: 'ACTIVE' }),
      ).resolves.toMatchObject({ status: 'ACTIVE' });
      await expect(
        run(MetaAdsUpdateCampaignDto, { status: 'PAUSED' }),
      ).resolves.toMatchObject({ status: 'PAUSED' });
    });

    it.each([
      ['no ad account', { adAccountId: undefined }],
      ['no name', { name: undefined }],
      ['a budget that is a string', { dailyBudget: '10' }],
      ['a budget over one billion', { lifetimeBudget: 1_000_000_001 }],
      ['a negative budget', { dailyBudget: -1 }],
    ])('refuses a new campaign with %s', async (_label, patch) => {
      await refuses(MetaAdsCreateCampaignDto, { ...campaign, ...patch });
    });

    it('refuses an update with an empty name', async () => {
      await refuses(MetaAdsUpdateCampaignDto, { name: '' });
    });
  });

  describe('ad set', () => {
    const targeting = {
      ageMax: 55,
      ageMin: 18,
      customAudiences: [{ id: 'aud_1' }],
      genders: [1],
      geoLocations: {
        cities: [{ distanceUnit: 'mile', key: 'c1', radius: 10 }],
        countries: ['US'],
        regions: [{ key: 'r1' }],
      },
      interests: [{ id: 'i1', name: 'Padel' }],
    };
    const adSet = {
      ...account,
      billingEvent: 'IMPRESSIONS',
      campaignId: '120000000001',
      name: 'S',
      optimizationGoal: 'REACH',
      targeting,
    };

    it('keeps every targeting field the Meta service reads', async () => {
      const result = await run(MetaAdsCreateAdSetDto, adSet);

      expect(result.targeting).toEqual(targeting);
    });

    it('drops a targeting key the service does not read', async () => {
      const result = await run(MetaAdsCreateAdSetDto, {
        ...adSet,
        targeting: { ageMin: 18, flexible_spec: [{ x: 1 }] },
      });

      expect(result.targeting).toEqual({ ageMin: 18 });
    });

    it.each([
      ['no targeting', { targeting: undefined }],
      ['targeting that is a string', { targeting: 'x' }],
      ['an age under 13', { targeting: { ageMin: 5 } }],
      [
        'countries that are numbers',
        { targeting: { geoLocations: { countries: [1] } } },
      ],
      [
        'an interest without a name',
        { targeting: { interests: [{ id: 'i' }] } },
      ],
      ['no billing event', { billingEvent: undefined }],
      ['no campaign', { campaignId: undefined }],
    ])('refuses %s', async (_label, patch) => {
      await refuses(MetaAdsCreateAdSetDto, { ...adSet, ...patch });
    });

    it('checks the targeting of an update the same way', async () => {
      await expect(
        run(MetaAdsUpdateAdSetDto, { dailyBudget: 20, targeting }),
      ).resolves.toMatchObject({ dailyBudget: 20 });
      await refuses(MetaAdsUpdateAdSetDto, { targeting: { ageMax: 200 } });
    });
  });

  describe('ad and media', () => {
    const ad = {
      ...account,
      adSetId: '120000000002',
      creative: { body: 'b', linkUrl: 'https://example.com', pageId: '99' },
      name: 'A',
    };

    it('keeps the creative fields', async () => {
      const result = await run(MetaAdsCreateAdDto, ad);

      expect(result.creative).toMatchObject(ad.creative);
    });

    it.each([
      ['no creative', { creative: undefined }],
      ['a creative without a link', { creative: { title: 't' } }],
      ['no ad set', { adSetId: undefined }],
    ])('refuses an ad with %s', async (_label, patch) => {
      await refuses(MetaAdsCreateAdDto, { ...ad, ...patch });
    });

    it('requires the address of an upload', async () => {
      await expect(
        run(MetaAdsUploadImageDto, {
          ...account,
          imageUrl: 'https://e.co/a.png',
        }),
      ).resolves.toMatchObject({ imageUrl: 'https://e.co/a.png' });
      await refuses(MetaAdsUploadImageDto, account);
      await refuses(MetaAdsUploadVideoDto, { ...account, videoUrl: 1 });
    });
  });
});
