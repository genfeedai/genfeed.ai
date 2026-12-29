import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import {
  checkAdDraft,
  getDraftPixel,
  patchAdDraft,
  toAdDraft,
  toReviewedAdDraft,
} from '@/features/ads/ads-create.helpers';
import type { AdDraft } from '@/features/ads/props/ads-create.props';

const defaults = { country: 'MT', currency: 'EUR', minDailyBudget: 5 };
const shop = { id: '111', name: 'Shop pixel' };
const blog = { id: '222', name: 'Blog pixel' };
const complete = {
  ...toAdDraft(defaults),
  bodies: [' Warm all winter. '],
  category: 'NONE',
  goal: 'TRAFFIC',
  headlines: ['Winter coats'],
  linkUrl: ' https://example.com/coats ',
  media: [{ id: 'image-1' }, { id: 'video-1' }] as IIngredient[],
  name: 'Winter launch',
} satisfies AdDraft;

describe('a new ad', () => {
  it('starts from the ad account, without assuming a special ad category', () => {
    expect(toAdDraft(defaults)).toMatchObject({
      ageMax: 65,
      ageMin: 18,
      category: '',
      goal: '',
      countries: ['MT'],
      dailyBudget: '5',
    });
    expect(toAdDraft({ currency: 'EUR' })).toMatchObject({
      countries: [],
      dailyBudget: '',
    });
  });

  it('accepts a complete ad and sends only trimmed, reviewed values', () => {
    expect(checkAdDraft(complete, defaults)).toEqual({});
    expect(
      toReviewedAdDraft(
        { ...complete, dailyBudget: '12.5' },
        {
          adAccountId: 'act_1',
          credentialId: 'login-1',
          platform: AdsPlatform.META,
        },
      ),
    ).toEqual({
      adAccountId: 'act_1',
      assetIds: ['image-1', 'video-1'],
      body: 'Warm all winter.',
      credentialId: 'login-1',
      delivery: {
        ageMax: 65,
        ageMin: 18,
        countries: ['MT'],
        dailyBudget: 12.5,
      },
      goal: 'TRAFFIC',
      headline: 'Winter coats',
      linkUrl: 'https://example.com/coats',
      name: 'Winter launch',
      specialAdCategories: ['NONE'],
    });
  });

  it.each([
    [{ media: [] }, { media: 'media' }],
    [{ name: ' ' }, { name: 'name' }],
    [{ headlines: ['Coats', ' '] }, { headlines: 'headline' }],
    [{ bodies: ['Warm', 'Warm '] }, { bodies: 'duplicate' }],
    [
      {
        bodies: ['1', '2', '3', '4', '5'],
        headlines: ['1', '2', '3', '4', '5', '6'],
      },
      { total: 'tooMany' },
    ],
    [{ linkUrl: 'example.com' }, { linkUrl: 'linkUrl' }],
    [{ linkUrl: 'http://example.com' }, { linkUrl: 'linkUrl' }],
    [{ category: '' }, { category: 'category' }],
    [{ goal: '' }, { goal: 'goal' }],
    [{ dailyBudget: '' }, { dailyBudget: 'budget' }],
    [{ dailyBudget: '0' }, { dailyBudget: 'budget' }],
    [{ dailyBudget: '4.99' }, { dailyBudget: 'budgetMinimum' }],
    [{ countries: [] }, { countries: 'countries' }],
    [{ ageMax: 20, ageMin: 30 }, { ageMax: 'ages' }],
  ] as [Partial<AdDraft>, object][])('refuses %o', (patch, errors) => {
    expect(checkAdDraft({ ...complete, ...patch }, defaults)).toEqual(errors);
  });

  it.each([
    ['no pixel', [], '', undefined],
    ['pixels that could not be loaded', undefined, '111', undefined],
    ['several pixels and none chosen', [shop, blog], '', undefined],
    ['several pixels and one chosen', [shop, blog], '222', blog],
    ['a single pixel', [shop], '', shop],
    ['a chosen pixel that is gone', [shop, blog], '999', undefined],
  ])('needs one pixel for sales: %s', (_name, pixels, pixelId, pixel) => {
    const sales = { ...complete, goal: 'SALES' as const, pixelId };
    expect(getDraftPixel(sales, pixels)).toEqual(pixel);
    expect(checkAdDraft(sales, { ...defaults, pixels })).toEqual(
      pixel ? {} : { pixelId: 'pixel' },
    );
    expect(
      toReviewedAdDraft(
        sales,
        {
          adAccountId: 'act_1',
          credentialId: 'login-1',
          platform: AdsPlatform.META,
        },
        pixels,
      ).pixelId,
    ).toBe(pixel?.id);
  });

  it('forgets the pixel when the goal goes back to traffic', () => {
    expect(
      toReviewedAdDraft(
        { ...complete, pixelId: '222' },
        {
          adAccountId: 'act_1',
          credentialId: 'login-1',
          platform: AdsPlatform.META,
        },
        [shop, blog],
      ),
    ).not.toHaveProperty('pixelId');
  });

  it('puts the ages back to what Meta fixes for housing', () => {
    const chosen = patchAdDraft(complete, { ageMax: 40, ageMin: 25 });
    expect(chosen).toMatchObject({ ageMax: 40, ageMin: 25 });
    expect(patchAdDraft(chosen, { category: 'HOUSING' })).toMatchObject({
      ageMax: 65,
      ageMin: 18,
    });
  });
});
