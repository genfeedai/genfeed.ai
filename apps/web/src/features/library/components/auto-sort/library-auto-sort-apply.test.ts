import type { ILibraryAutoSortGroup } from '@genfeedai/contracts/api-types/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildLibraryAutoSortApplyGroups,
  hasBlankLibraryAutoSortLabel,
} from './library-auto-sort-apply';

function item(id: string) {
  return {
    confidence: 0.9,
    id,
    kind: 'product' as const,
    reason: 'A product shot',
    source: 'vision' as const,
    thumbnailUrl: null,
  };
}

const PRODUCTS: ILibraryAutoSortGroup = {
  folderId: 'folder-products',
  folderLabel: 'Products',
  items: [item('bottle'), item('box')],
  kind: 'product',
};

const PEOPLE: ILibraryAutoSortGroup = {
  folderId: null,
  folderLabel: 'People',
  items: [item('selfie')],
  kind: 'person',
};

describe('buildLibraryAutoSortApplyGroups', () => {
  it('files an untouched group into its existing folder and a new one by label', () => {
    expect(
      buildLibraryAutoSortApplyGroups([PRODUCTS, PEOPLE], {}, new Set()),
    ).toEqual([
      { folderId: 'folder-products', ingredientIds: ['bottle', 'box'] },
      { ingredientIds: ['selfie'], label: 'People' },
    ]);
  });

  it('files a renamed group by its new label, not the matched folder', () => {
    expect(
      buildLibraryAutoSortApplyGroups(
        [PRODUCTS],
        { product: '  Packshots ' },
        new Set(),
      ),
    ).toEqual([{ ingredientIds: ['bottle', 'box'], label: 'Packshots' }]);
  });

  it('leaves out excluded images and groups left empty', () => {
    expect(
      buildLibraryAutoSortApplyGroups(
        [PRODUCTS, PEOPLE],
        {},
        new Set(['box', 'selfie']),
      ),
    ).toEqual([{ folderId: 'folder-products', ingredientIds: ['bottle'] }]);
  });

  it('flags a filing group whose name was cleared', () => {
    const groups = buildLibraryAutoSortApplyGroups(
      [PEOPLE],
      { person: '   ' },
      new Set(),
    );
    expect(hasBlankLibraryAutoSortLabel(groups)).toBe(true);
    expect(
      hasBlankLibraryAutoSortLabel(
        buildLibraryAutoSortApplyGroups([PEOPLE], {}, new Set()),
      ),
    ).toBe(false);
  });
});
