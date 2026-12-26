// @vitest-environment jsdom
import type { IFolder } from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const route = vi.hoisted(() => ({
  pathname: '/acme/brand/library/assets',
  search: '',
}));

vi.mock('next/navigation', () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(route.search),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/brand${path}` }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => vi.fn(),
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock('@/features/library/hooks/use-library-folder-move', () => ({
  useLibraryFolderMove: () => ({ moveToFolder: vi.fn() }),
}));

vi.mock('@/features/library/hooks/use-library-folders', () => ({
  LIBRARY_FOLDERS_QUERY_KEY: 'library-folders',
  useLibraryFolders: () => ({
    brandId: 'brand',
    folderScope: 'brand',
    folders: [{ id: 'folder-1', label: 'Campaigns' }] as IFolder[],
    isLoading: false,
    refetch: vi.fn(),
  }),
}));

vi.mock('@/components/lazy/modal/LazyModal', () => ({
  LazyModalFolder: () => null,
}));

vi.mock('@/components/menus/item/MenuItem', () => ({
  default: ({ isActive, label }: { isActive?: boolean; label?: string }) => (
    <li data-testid="library-page" data-selected={String(Boolean(isActive))}>
      {label}
    </li>
  ),
}));

vi.mock('@/components/folders/sidebar/FoldersSidebar', () => ({
  default: ({ selectedFolderId }: { selectedFolderId?: string | null }) => (
    <div data-testid="folders" data-folder={selectedFolderId ?? ''} />
  ),
}));

import LibrarySidebarNav from './library-sidebar-nav';

const selectedPages = () =>
  screen
    .getAllByTestId('library-page')
    .filter((row) => row.dataset.selected === 'true')
    .map((row) => row.textContent);

describe('LibrarySidebarNav', () => {
  beforeEach(() => {
    route.pathname = '/acme/brand/library/assets';
    route.search = '';
  });

  it('fades the folders at both ends of their scroll area', () => {
    render(<LibrarySidebarNav />);

    expect(
      screen.getByTestId('folders').closest('.overflow-y-auto'),
    ).toHaveClass('scroll-fade-y');
  });

  it('highlights the page while no folder is open', () => {
    render(<LibrarySidebarNav />);

    expect(selectedPages()).toEqual(['Assets']);
    expect(screen.getByTestId('folders')).toHaveAttribute('data-folder', '');
  });

  it('highlights only the folder while one is open', () => {
    route.search = 'folder=folder-1';
    render(<LibrarySidebarNav />);

    expect(selectedPages()).toEqual([]);
    expect(screen.getByTestId('folders')).toHaveAttribute(
      'data-folder',
      'folder-1',
    );
  });

  it('ignores a leftover folder on a page that does not list assets', () => {
    route.pathname = '/acme/brand/library/overview';
    route.search = 'folder=folder-1';
    render(<LibrarySidebarNav />);

    expect(selectedPages()).toEqual(['Overview']);
    expect(screen.getByTestId('folders')).toHaveAttribute('data-folder', '');
  });
});
