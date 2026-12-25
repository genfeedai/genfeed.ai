import { BrandReachService } from '@api/collections/brands/services/brand-reach.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { PublicBrandReachController } from '@api/endpoints/public/controllers/brands/public.brand-reach.controller';
import { testId } from '@helpers/testing/test-id.helper';
import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const BRAND_ID = testId('brand');

describe('PublicBrandReachController', () => {
  const findOne = vi.fn();
  let controller: PublicBrandReachController;

  beforeEach(async () => {
    findOne.mockReset();
    const module = await Test.createTestingModule({
      controllers: [PublicBrandReachController],
      providers: [
        { provide: BrandsService, useValue: { findOne } },
        {
          // Totals exist only for the one organization the brand belongs to.
          provide: BrandReachService,
          useValue: {
            findAnalyticsForBrand: async (
              _brandId: string,
              organizationId: string,
            ) => ({
              platforms:
                organizationId === 'org_profile'
                  ? [
                      {
                        engagements: 12,
                        followers: 6789,
                        platform: 'instagram',
                        posts: 3,
                        views: 345,
                      },
                    ]
                  : [],
              totals: {
                engagements: organizationId === 'org_profile' ? 12 : 0,
                followers: organizationId === 'org_profile' ? 6789 : null,
                views: organizationId === 'org_profile' ? 345 : 0,
              },
            }),
            findPublicForBrand: async (
              _brandId: string,
              organizationId: string,
            ) =>
              organizationId === 'org_profile'
                ? {
                    engagements: 12,
                    followers: 6789,
                    views: 345,
                  }
                : {
                    engagements: 0,
                    followers: null,
                    views: 0,
                  },
          },
        },
      ],
    }).compile();
    controller = module.get(PublicBrandReachController);
  });

  it('answers the totals of a public brand', async () => {
    findOne.mockResolvedValue({ id: BRAND_ID, organizationId: 'org_profile' });

    await expect(controller.findBrandReach(BRAND_ID)).resolves.toEqual({
      data: { engagements: 12, followers: 6789, views: 345 },
    });
  });

  it('answers nothing for a brand that is missing or not public', async () => {
    findOne.mockResolvedValue(null);

    await expect(controller.findBrandReach(BRAND_ID)).resolves.toEqual({
      data: null,
    });
  });

  it('answers nothing for a public brand whose owner turned Public analytics off', async () => {
    findOne.mockResolvedValue({
      id: BRAND_ID,
      isPublicAnalyticsEnabled: false,
      organizationId: 'org_profile',
    });

    await expect(controller.findBrandReach(BRAND_ID)).resolves.toEqual({
      data: null,
    });
  });

  it('answers nothing for a malformed brand id', async () => {
    await expect(controller.findBrandReach('not an id')).resolves.toEqual({
      data: null,
    });
  });

  describe('findBrandAnalytics', () => {
    it('answers the totals and each platform of a public brand', async () => {
      findOne.mockResolvedValue({
        id: BRAND_ID,
        organizationId: 'org_profile',
      });

      await expect(controller.findBrandAnalytics(BRAND_ID)).resolves.toEqual({
        data: {
          platforms: [
            {
              engagements: 12,
              followers: 6789,
              platform: 'instagram',
              posts: 3,
              views: 345,
            },
          ],
          totals: { engagements: 12, followers: 6789, views: 345 },
        },
      });
    });

    it('answers nothing for a brand that is missing, not public or with Public analytics off', async () => {
      findOne.mockResolvedValueOnce(null);
      await expect(controller.findBrandAnalytics(BRAND_ID)).resolves.toEqual({
        data: null,
      });

      findOne.mockResolvedValueOnce({
        id: BRAND_ID,
        isPublicAnalyticsEnabled: false,
        organizationId: 'org_profile',
      });
      await expect(controller.findBrandAnalytics(BRAND_ID)).resolves.toEqual({
        data: null,
      });
    });

    it('answers nothing for a malformed brand id', async () => {
      await expect(controller.findBrandAnalytics('not an id')).resolves.toEqual(
        { data: null },
      );
    });
  });
});
