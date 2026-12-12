import {
  buildFolderScope,
  isFolderInScope,
} from '@api/collections/folders/utils/folder-scope.util';

describe('folder scope', () => {
  it('lists shared folders, plus the brand folders when a brand is set', () => {
    expect(buildFolderScope('org-a')).toEqual([
      { brandId: null, organizationId: 'org-a' },
    ]);
    expect(buildFolderScope('org-a', 'brand-a')).toEqual([
      { brandId: null, organizationId: 'org-a' },
      { brandId: 'brand-a', organizationId: 'org-a' },
    ]);
  });

  it('accepts live shared and own-brand folders of the organization only', () => {
    const shared = {
      brandId: null,
      isDeleted: false,
      organizationId: 'org-a',
    };
    expect(isFolderInScope(shared, 'org-a', 'brand-a')).toBe(true);
    expect(
      isFolderInScope({ ...shared, brandId: 'brand-a' }, 'org-a', 'brand-a'),
    ).toBe(true);
    expect(
      isFolderInScope({ ...shared, brandId: 'brand-b' }, 'org-a', 'brand-a'),
    ).toBe(false);
    expect(isFolderInScope({ ...shared, brandId: 'brand-a' }, 'org-a')).toBe(
      false,
    );
    expect(isFolderInScope(shared, 'org-b', 'brand-a')).toBe(false);
    expect(isFolderInScope({ ...shared, isDeleted: true }, 'org-a')).toBe(
      false,
    );
    expect(isFolderInScope(shared, '', 'brand-a')).toBe(false);
  });
});
