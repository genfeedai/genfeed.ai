import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AssetsTab from './AssetsTab';

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  query: {} as {
    data?: { items: unknown[] };
    isError: boolean;
    isPending: boolean;
    refetch: () => void;
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
// Loads the tiles' translations on pages outside the Library; the route
// coverage contract checks that it delivers them.
vi.mock('@app-i18n/AppGlobalModalIntlBoundary', () => ({
  AppAssetCatalogBoundary: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: 'brand-1', organizationId: 'org-1' }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/moonrise${path}` }),
}));
vi.mock('@hooks/auth/use-authed-query/use-authed-query', () => ({
  useAuthedQuery: () => mocks.query,
}));
vi.mock(
  '@/hooks/ui/ingredient/use-ingredient-sidebar/use-ingredient-sidebar',
  () => ({
    useIngredientSidebar: () => ({ openIngredientSidebar: mocks.open }),
  }),
);
// The Library's own tile, whose media needs a signed delivery grant.
vi.mock('@ui/lazy/masonry/LazyMasonry', () => ({
  LazyMasonryImage: ({
    image,
    onClickIngredient,
  }: {
    image: IIngredient;
    onClickIngredient: (ingredient: IIngredient) => void;
  }) => (
    <button onClick={() => onClickIngredient(image)} type="button">
      {`Open ${image.id}`}
    </button>
  ),
}));

describe('AssetsTab', () => {
  beforeEach(() => {
    mocks.open.mockReset();
    mocks.query = { isError: false, isPending: false, refetch: vi.fn() };
  });

  it('shows assets as Library tiles and opens one in Details', () => {
    const asset = {
      category: 'IMAGE',
      createdAt: new Date().toISOString(),
      id: 'asset-1',
      metadataLabel: 'Beach still',
    };
    mocks.query.data = { items: [asset] };
    render(<AssetsTab />);

    expect(screen.getByTestId('ingredient-tile-caption')).toHaveTextContent(
      'Beach still',
    );
    // The panel's own "Newest" title is the only heading: no day groups.
    expect(screen.getAllByRole('heading')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Open asset-1' }));
    expect(mocks.open).toHaveBeenCalledWith(asset);
  });

  it('loads as a masonry of tiles, not a list of rows', () => {
    mocks.query.isPending = true;
    render(<AssetsTab />);

    expect(
      screen
        .getByRole('status', { name: 'Loading' })
        .querySelector('[data-masonry-layout]'),
    ).not.toBeNull();
  });
});
