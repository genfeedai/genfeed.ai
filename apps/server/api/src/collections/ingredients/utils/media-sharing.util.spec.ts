import { resolveDefaultMediaScope } from '@api/collections/ingredients/utils/media-sharing.util';
import {
  AssetScope,
  BRAND_SHARED_MEDIA_CATEGORIES,
  IngredientCategory,
} from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

describe('resolveDefaultMediaScope', () => {
  it.each(BRAND_SHARED_MEDIA_CATEGORIES)(
    'shares new %s media with its brand',
    (category) => {
      expect(resolveDefaultMediaScope({ brandId: 'brand-1', category })).toBe(
        AssetScope.BRAND,
      );
    },
  );

  it.each([
    IngredientCategory.VOICE,
    IngredientCategory.AVATAR,
    IngredientCategory.TEXT,
    IngredientCategory.SOURCE,
  ])('leaves %s records to their own rules', (category) => {
    expect(
      resolveDefaultMediaScope({ brandId: 'brand-1', category }),
    ).toBeUndefined();
  });

  it('keeps media without a brand, and versions of a private asset, private', () => {
    const category = IngredientCategory.IMAGE;
    expect(resolveDefaultMediaScope({ category })).toBeUndefined();
    expect(
      resolveDefaultMediaScope({
        brandId: 'brand-1',
        category,
        parentScope: AssetScope.USER,
      }),
    ).toBeUndefined();
    expect(
      resolveDefaultMediaScope({
        brandId: 'brand-1',
        category,
        parentScope: AssetScope.BRAND,
      }),
    ).toBe(AssetScope.BRAND);
  });
});
