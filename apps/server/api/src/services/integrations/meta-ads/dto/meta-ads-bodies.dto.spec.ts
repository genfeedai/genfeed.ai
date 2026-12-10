import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { MetaAdsController } from '@api/services/integrations/meta-ads/controllers/meta-ads.controller';
import { MetaAdsBulkController } from '@api/services/integrations/meta-ads/controllers/meta-ads-bulk.controller';
import { MetaAdsOptimizationController } from '@api/services/integrations/meta-ads/controllers/meta-ads-optimization.controller';
import {
  MetaAdsBulkJobUpdateDto,
  MetaAdsBulkUploadDto,
  MetaAdsOptimizationConfigDto,
  MetaAdsReviewRecommendationDto,
} from '@api/services/integrations/meta-ads/dto/meta-ads-automation.dto';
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

const ID = '0b1f1f77-bcf8-4cd7-9943-9011a2b3c4d5';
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
      [
        MetaAdsOptimizationController.prototype,
        'updateRecommendation',
        MetaAdsReviewRecommendationDto,
      ],
      [
        MetaAdsOptimizationController.prototype,
        'updateConfig',
        MetaAdsOptimizationConfigDto,
      ],
      [
        MetaAdsBulkController.prototype,
        'createBulkUpload',
        MetaAdsBulkUploadDto,
      ],
      [MetaAdsBulkController.prototype, 'updateJob', MetaAdsBulkJobUpdateDto],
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

  describe('optimization', () => {
    it('accepts a review and refuses a status outside it', async () => {
      await expect(
        run(MetaAdsReviewRecommendationDto, {
          reason: 'ok',
          status: 'approved',
        }),
      ).resolves.toMatchObject({ status: 'approved' });
      await refuses(MetaAdsReviewRecommendationDto, { status: 'executed' });
      await refuses(MetaAdsReviewRecommendationDto, {});
    });

    it('stores only the settings, never the raw config object', async () => {
      const result = await run(MetaAdsOptimizationConfigDto, {
        config: { organizationId: 'other' },
        isEnabled: true,
        maxTotalDailySpend: 100,
      });

      expect(result).toEqual({ isEnabled: true, maxTotalDailySpend: 100 });
    });

    it.each([
      ['a flag that is a string', { isEnabled: 'yes' }],
      ['a negative limit', { maxCpm: -1 }],
      ['a window of 0 days', { analysisWindow: 0 }],
      ['a spend that is a string', { maxTotalDailySpend: '100' }],
    ])('refuses %s', async (_label, body) => {
      await refuses(MetaAdsOptimizationConfigDto, body);
    });
  });

  describe('bulk upload', () => {
    const upload = {
      adAccountId: 'act_1',
      adSetId: 'adset_1',
      bodyCopies: ['b'],
      campaignId: 'camp_1',
      creativeSource: 'manual-upload',
      credentialId: ID,
      headlines: ['h'],
      images: ['https://e.co/a.jpg'],
      linkUrl: 'https://example.com',
      videos: [],
    };

    it('accepts a job', async () => {
      await expect(run(MetaAdsBulkUploadDto, upload)).resolves.toMatchObject({
        credentialId: ID,
      });
    });

    it.each([
      ['a credential that is not an entity id', { credentialId: 'x' }],
      ['a creative source outside the list', { creativeSource: 'web' }],
      ['no headlines', { headlines: [] }],
      [
        'more than 25 headlines',
        { headlines: Array.from({ length: 26 }, () => 'h') },
      ],
      [
        'more than 50 images',
        { images: Array.from({ length: 51 }, () => 'u') },
      ],
      ['images that are not strings', { images: [1] }],
      ['no link', { linkUrl: undefined }],
    ])('refuses %s', async (_label, patch) => {
      await refuses(MetaAdsBulkUploadDto, { ...upload, ...patch });
    });

    it('accepts a known job status only', async () => {
      await expect(
        run(MetaAdsBulkJobUpdateDto, { status: 'cancelled' }),
      ).resolves.toMatchObject({ status: 'cancelled' });
      await refuses(MetaAdsBulkJobUpdateDto, { status: 'deleted' });
    });
  });
});
