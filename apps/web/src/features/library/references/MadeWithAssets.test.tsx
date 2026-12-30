import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MadeWithAssets from './MadeWithAssets';

const mocks = vi.hoisted(() => ({
  assets: {} as {
    data?: { items: unknown[]; total: number };
    isError: boolean;
    isPending: boolean;
    refetch: () => void;
  },
  open: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/moonrise${path}` }),
}));
vi.mock('./use-character-assets', () => ({
  useCharacterAssets: () => mocks.assets,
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

const renderAssets = () =>
  render(<MadeWithAssets characterId="character-1" label="Maya Rivers" />);

describe('MadeWithAssets', () => {
  beforeEach(() => {
    mocks.open.mockReset();
    mocks.assets = { isError: false, isPending: false, refetch: vi.fn() };
  });

  it('shows the assets and links to all of them in the Library', () => {
    const asset = {
      category: 'IMAGE',
      id: 'asset-1',
      metadataLabel: 'Beach still',
    };
    mocks.assets.data = { items: [asset], total: 24 };
    renderAssets();

    expect(
      screen.getByRole('heading', { name: 'Made With Maya' }),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'View all 24' })).toHaveAttribute(
      'href',
      '/acme/moonrise/library/assets?characters=character-1',
    );

    // The Library tile names the asset over the picture, not in a card below.
    expect(screen.getByTestId('ingredient-tile-caption')).toHaveTextContent(
      'Beach still',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open asset-1' }));
    expect(mocks.open).toHaveBeenCalledWith(asset);
  });

  it('says when nothing was made, with no link to an empty list', () => {
    mocks.assets.data = { items: [], total: 0 };
    renderAssets();

    expect(
      screen.getByText('Nothing has been made with this character yet.'),
    ).toBeVisible();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows loading, then an error that can be retried', () => {
    mocks.assets.isPending = true;
    const { rerender } = renderAssets();
    expect(
      screen.getByRole('status', { name: 'Loading assets' }),
    ).toBeVisible();

    mocks.assets = { isError: true, isPending: false, refetch: vi.fn() };
    rerender(<MadeWithAssets characterId="character-1" label="Maya Rivers" />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'These assets could not be loaded.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mocks.assets.refetch).toHaveBeenCalled();
  });
});
