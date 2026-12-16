import { AdsResearchController } from '@api/endpoints/ads-research/ads-research.controller';
import {
  AdsResearchActionDto,
  AdsResearchLaunchPrepDto,
} from '@api/endpoints/ads-research/dto/ads-research-action.dto';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { type ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const BRAND_ID = '0b1f1f77-bcf8-4cd7-9943-9011a2b3c4d5';

describe('ads research action bodies', () => {
  const pipe = new ValidationPipe();
  const run = (
    metatype: new () => object,
    value: unknown,
  ): Promise<Record<string, unknown>> =>
    pipe.transform(value, {
      metatype,
      type: 'body',
    } as ArgumentMetadata) as Promise<Record<string, unknown>>;

  it('binds each handler body to its DTO class', () => {
    const paramTypes = (method: string) =>
      Reflect.getMetadata(
        'design:paramtypes',
        AdsResearchController.prototype,
        method,
      ) as unknown[];

    expect(paramTypes('generateAdPack')[1]).toBe(AdsResearchActionDto);
    expect(paramTypes('createRemixWorkflow')[1]).toBe(AdsResearchActionDto);
    expect(paramTypes('prepareCampaignForReview')[1]).toBe(
      AdsResearchLaunchPrepDto,
    );
  });

  it('accepts a public ad for a brand and drops undeclared fields', async () => {
    const body = await run(AdsResearchActionDto, {
      adId: 'ad-1',
      brandId: BRAND_ID,
      organizationId: 'someone-elses-org',
      source: 'public',
    });

    expect(body.brandId).toBe(BRAND_ID);
    expect(body).not.toHaveProperty('organizationId');
  });

  it.each([
    ['a missing ad id', { source: 'public' }],
    [
      'a source that is neither public nor my_accounts',
      { adId: 'a', source: 'all' },
    ],
    [
      'a brand id that is not an entity id',
      { adId: 'a', brandId: 'x', source: 'public' },
    ],
    [
      'a credential id that is not an entity id',
      { adId: 'a', credentialId: { $ne: '' }, source: 'my_accounts' },
    ],
    [
      'a platform the app does not know',
      { adId: 'a', platform: 'myspace', source: 'public' },
    ],
    [
      'an ads platform research has no source for',
      { adId: 'a', platform: 'linkedin', source: 'my_accounts' },
    ],
  ])('rejects %s', async (_label, value) => {
    await expect(run(AdsResearchActionDto, value)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('bounds the launch budget', async () => {
    await expect(
      run(AdsResearchLaunchPrepDto, {
        adId: 'a',
        dailyBudget: -5,
        source: 'public',
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      run(AdsResearchLaunchPrepDto, {
        adId: 'a',
        dailyBudget: 50,
        source: 'public',
      }),
    ).resolves.toMatchObject({ dailyBudget: 50 });
  });
});
