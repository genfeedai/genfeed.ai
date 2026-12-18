import { LibraryPlace, PageScope } from '@genfeedai/contracts';
import type { IFolder } from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LibraryBrowser from './library-browser';

const mocks = vi.hoisted(() => ({
  folderId: '',
  folders: [] as IFolder[],
  useLibraryFolders: vi.fn(),
}));

vi.mock('@contexts/content/ingredients-context/ingredients-context', () => ({
  IngredientsProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock(
  '@contexts/content/ingredients-header-context/ingredients-header-context',
  () => ({
    IngredientsHeaderProvider: ({ children }: { children: ReactNode }) => (
      <>{children}</>
    ),
  }),
);

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ brandId: 'brand-1', organizationId: 'org-1' }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => path }),
}));

vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useIsAppAvailable: () => false,
}));

vi.mock('@/components/tags/library-tag-picker/use-library-tags', () => ({
  useLibraryTags: () => ({ tags: [] }),
}));

vi.mock('@/features/library/hooks/use-library-summary', () => ({
  useLibrarySummary: () => ({ summary: undefined }),
}));

vi.mock('@/features/library/hooks/use-library-folders', () => ({
  useLibraryFolders: (options?: { isEnabled?: boolean }) =>
    mocks.useLibraryFolders(options),
}));

vi.mock('./use-library-character-options', () => ({
  useLibraryCharacterOptions: () => [],
}));

vi.mock('./use-library-browser', () => ({
  useLibraryBrowser: () => ({
    categories: [],
    characters: [],
    contextValue: {
      activeTypeLabel: undefined,
      filters: {},
      ingredientType: 'ingredients',
      isRefreshing: false,
      onRefresh: vi.fn(),
      query: {},
      setFilters: vi.fn(),
      setIngredientType: vi.fn(),
      setIsRefreshing: vi.fn(),
      setQuery: vi.fn(),
      viewMode: 'grid',
    },
    folderId: mocks.folderId,
    handleCategoriesChange: vi.fn(),
    handleCharactersChange: vi.fn(),
    handleClearAllFilters: vi.fn(),
    handleOriginsChange: vi.fn(),
    handlePlaceChange: vi.fn(),
    handleRefresh: vi.fn(),
    handleReviewChange: vi.fn(),
    handleSearchChange: vi.fn(),
    handleSortChange: vi.fn(),
    handleStatusChange: vi.fn(),
    handleTagMatchChange: vi.fn(),
    handleTagsChange: vi.fn(),
    handleUpload: vi.fn(),
    handleViewModeChange: vi.fn(),
    isRefreshing: false,
    origins: [],
    place: LibraryPlace.ASSETS,
    review: undefined,
    search: '',
    shelf: undefined,
    sort: 'createdAt: -1',
    tagMatch: 'any',
    tags: [],
    viewMode: 'grid',
  }),
}));

vi.mock('./library-browser-toolbar', () => ({
  default: () => null,
  LibraryBrowserOverflowMenu: () => null,
  LibraryBrowserSearch: () => null,
}));

vi.mock('@ui/buttons/refresh/button-refresh/ButtonRefresh', () => ({
  default: () => null,
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({ children, label }: { children?: ReactNode; label?: string }) => (
    <div data-testid="library-container">
      <h1>{label}</h1>
      {children}
    </div>
  ),
}));

describe('LibraryBrowser', () => {
  beforeEach(() => {
    mocks.folderId = '';
    mocks.folders = [
      { id: 'folder-padel', label: 'PAdel' } as IFolder,
      { id: 'folder-pfp', label: 'PFP' } as IFolder,
    ];
    mocks.useLibraryFolders.mockImplementation(() => ({
      folders: mocks.folders,
    }));
  });

  it('shows All assets when no folder is selected', () => {
    render(
      <LibraryBrowser place={LibraryPlace.ASSETS} scope={PageScope.BRAND}>
        <div>Grid</div>
      </LibraryBrowser>,
    );

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'All assets',
    );
    expect(mocks.useLibraryFolders).toHaveBeenCalledWith({ isEnabled: false });
  });

  it('shows the selected folder name in the page header', () => {
    mocks.folderId = 'folder-padel';

    render(
      <LibraryBrowser place={LibraryPlace.ASSETS} scope={PageScope.BRAND}>
        <div>Grid</div>
      </LibraryBrowser>,
    );

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'PAdel',
    );
    expect(mocks.useLibraryFolders).toHaveBeenCalledWith({ isEnabled: true });
  });

  it('updates the header when the selected folder is renamed', () => {
    mocks.folderId = 'folder-padel';

    const { rerender } = render(
      <LibraryBrowser place={LibraryPlace.ASSETS} scope={PageScope.BRAND}>
        <div>Grid</div>
      </LibraryBrowser>,
    );

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'PAdel',
    );

    mocks.folders = [{ id: 'folder-padel', label: 'Padel' } as IFolder];
    rerender(
      <LibraryBrowser place={LibraryPlace.ASSETS} scope={PageScope.BRAND}>
        <div>Grid</div>
      </LibraryBrowser>,
    );

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Padel',
    );
  });
});
