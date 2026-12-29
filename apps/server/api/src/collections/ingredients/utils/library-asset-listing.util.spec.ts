import { HIDDEN_LIBRARY_ASSET_STATUSES } from '@api/collections/ingredients/constants/library-asset-listing.constants';
import {
  buildLibraryAssetWhere,
  buildTrashStateWhere,
  partitionAssetIds,
} from '@api/collections/ingredients/utils/library-asset-listing.util';
import { buildVisibleMediaFilter } from '@api/collections/ingredients/utils/media-sharing.util';
import { IngredientCategory, IngredientOrigin } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';

describe('buildLibraryAssetWhere', () => {
  const viewerId = testId('viewer');

  it('hides unusable and training assets when no filter is given', () => {
    expect(
      buildLibraryAssetWhere({ category: IngredientCategory.IMAGE, viewerId }),
    ).toEqual({
      AND: [buildVisibleMediaFilter({ id: viewerId, userId: viewerId })],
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
        viewerId,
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
        viewerId,
      }),
    ).toHaveProperty('folderId', null);
    expect(
      buildLibraryAssetWhere({ category: IngredientCategory.IMAGE, viewerId }),
    ).not.toHaveProperty('folderId');
  });
});

describe('partitionAssetIds', () => {
  it('fails missing and unmanageable ids and keeps the requested order', () => {
    expect(
      partitionAssetIds(
        ['own-asset', 'missing', 'colleagues', 'shared'],
        new Set(['shared', 'own-asset']),
      ),
    ).toEqual({
      changed: ['own-asset', 'shared'],
      failed: ['missing', 'colleagues'],
    });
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
