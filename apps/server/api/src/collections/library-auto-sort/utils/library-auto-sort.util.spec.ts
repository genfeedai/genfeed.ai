import {
  classifyLibraryAssetByRule,
  findLibraryAutoSortFolder,
  isFiledLibraryAutoSortKind,
  LIBRARY_AUTO_SORT_MIN_CONFIDENCE,
} from '@api/collections/library-auto-sort/utils/library-auto-sort.util';
import { testId } from '@helpers/testing/test-id.helper';
import { describe, expect, it } from 'vitest';

describe('library-auto-sort.util', () => {
  it('files character references without asking the model', () => {
    expect(
      classifyLibraryAssetByRule({
        isCharacterReference: true,
        label: 'Screenshot 2026-12-01.png',
      }),
    ).toEqual(expect.objectContaining({ confidence: 1, kind: 'character' }));
  });

  it('recognises screenshot file names in several spellings', () => {
    for (const label of [
      'Screenshot 2026-12-01 at 10.00.png',
      'Screen Shot 2024-01-01.png',
      'CleanShot 2026-12-01.png',
      "Capture d'écran 2026-12-01.png",
    ]) {
      expect(
        classifyLibraryAssetByRule({ isCharacterReference: false, label })
          ?.kind,
      ).toBe('screenshot');
    }
  });

  it('leaves everything else to the model', () => {
    expect(
      classifyLibraryAssetByRule({
        isCharacterReference: false,
        label: 'IMG_2041.jpg',
      }),
    ).toBeNull();
    expect(
      classifyLibraryAssetByRule({ isCharacterReference: false }),
    ).toBeNull();
  });

  it('files only confident answers of a real kind', () => {
    expect(
      isFiledLibraryAutoSortKind({
        confidence: LIBRARY_AUTO_SORT_MIN_CONFIDENCE,
        kind: 'photo',
      }),
    ).toBe(true);
    expect(
      isFiledLibraryAutoSortKind({
        confidence: LIBRARY_AUTO_SORT_MIN_CONFIDENCE - 0.01,
        kind: 'photo',
      }),
    ).toBe(false);
    expect(isFiledLibraryAutoSortKind({ confidence: 1, kind: 'other' })).toBe(
      false,
    );
  });

  it('matches folder labels loosely and prefers the brand folder', () => {
    const organizationFolder = {
      brandId: null,
      id: testId('folder', 1),
      label: 'Products',
    };
    const brandFolder = {
      brandId: testId('brand'),
      id: testId('folder', 2),
      label: 'products ',
    };
    expect(
      findLibraryAutoSortFolder([organizationFolder, brandFolder], 'PRODUCTS'),
    ).toBe(brandFolder);
    expect(findLibraryAutoSortFolder([organizationFolder], 'People')).toBe(
      undefined,
    );
  });
});
