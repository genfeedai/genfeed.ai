import { HIDDEN_LIBRARY_ASSET_STATUSES } from '@api/collections/ingredients/constants/library-asset-listing.constants';
import {
  buildLibraryAssetWhere,
  buildTrashStateWhere,
  partitionEditableAssetIds,
} from '@api/collections/ingredients/utils/library-asset-listing.util';
import {
  AssetScope,
  IngredientCategory,
  IngredientOrigin,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';

describe('buildLibraryAssetWhere', () => {
  it('hides unusable and training assets when no filter is given', () => {
    expect(
      buildLibraryAssetWhere({ category: IngredientCategory.IMAGE }),
    ).toEqual({
      category: IngredientCategory.IMAGE,
      status: { notIn: [...HIDDEN_LIBRARY_ASSET_STATUSES] },
      trainingId: null,
    });
  });

  it('adds brand, folder, case-insensitive label search and origin', () => {
    const brandId = testId('brand');
    expect(
      buildLibraryAssetWhere({
        brandId,
        category: IngredientCategory.VIDEO,
        folderId: 'folder-1',
        labelQuery: 'launch',
        origin: IngredientOrigin.UPLOADED,
      }),
    ).toMatchObject({
      brandId,
      folderId: 'folder-1',
      metadata: { label: { contains: 'launch', mode: 'insensitive' } },
      origin: IngredientOrigin.UPLOADED,
    });
  });

  it('keeps a null folder as the unfiled filter and leaves an absent one out', () => {
    expect(
      buildLibraryAssetWhere({
        category: IngredientCategory.IMAGE,
        folderId: null,
      }),
    ).toHaveProperty('folderId', null);
    expect(
      buildLibraryAssetWhere({ category: IngredientCategory.IMAGE }),
    ).not.toHaveProperty('folderId');
  });
});

describe('partitionEditableAssetIds', () => {
  const userId = testId('user');
  const brandId = testId('brand');

  it('fails missing and non-editable ids and keeps the requested order', () => {
    const rows = [
      { brandId, id: 'brand-asset', scope: AssetScope.BRAND, userId: 'other' },
      { brandId: null, id: 'own-asset', scope: 'USER', userId },
      {
        brandId: 'other-brand',
        id: 'foreign-brand',
        scope: AssetScope.BRAND,
        userId: 'other',
      },
    ];

    const result = partitionEditableAssetIds(
      ['own-asset', 'missing', 'foreign-brand', 'brand-asset'],
      rows,
      { brandId, userId },
    );

    expect(result.changed).toEqual(['own-asset', 'brand-asset']);
    expect(result.failed).toEqual(['missing', 'foreign-brand']);
    expect([...result.permittedIds].sort()).toEqual([
      'brand-asset',
      'own-asset',
    ]);
  });
});

describe('buildTrashStateWhere', () => {
  it('reads live rows to trash and unpurged trashed rows to restore', () => {
    expect(buildTrashStateWhere(true)).toEqual({});
    expect(buildTrashStateWhere(false)).toEqual({
      isDeleted: true,
      storagePurgedAt: null,
    });
  });
});
