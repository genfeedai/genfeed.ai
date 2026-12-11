import { LIBRARY_BULK_TAG_LIMIT } from '@genfeedai/contracts/constants';
import type { IFolder, IIngredient } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SelectionMoveAction from './SelectionMoveAction';

/**
 * In-memory library: which folder each asset is filed in (null is "All
 * assets"), the toasts the member saw, and whether the selection was cleared.
 */
const library = vi.hoisted(() => ({
  failIds: new Set<string>(),
  filing: {} as Record<string, string | null>,
  folders: [] as IFolder[],
  selectionCleared: false,
  toasts: [] as string[],
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: (message: string) => library.toasts.push(`error: ${message}`),
      success: (message: string) => library.toasts.push(message),
    }),
  },
}));

vi.mock('@/features/library/hooks/use-library-folders', () => ({
  useLibraryFolders: () => ({ folders: library.folders, isLoading: false }),
}));

vi.mock('@/features/library/hooks/use-library-folder-move', () => ({
  useLibraryFolderMove: () => ({
    isMoving: false,
    moveToFolder: async (ids: string[], folder: IFolder | null) => {
      let moved = 0;
      let failed = 0;
      for (const id of ids) {
        if (library.failIds.has(id)) {
          failed += 1;
        } else {
          library.filing[id] = folder?.id ?? null;
          moved += 1;
        }
      }
      return { failed, moved };
    },
  }),
}));

const pfp = { id: 'folder-pfp', label: 'PFP' } as IFolder;
const brand = { id: 'folder-brand', label: 'Brand' } as IFolder;
const nested = {
  id: 'folder-nested',
  label: 'Headshots',
  parentId: 'folder-pfp',
} as IFolder;

function assets(count: number, folder?: string): IIngredient[] {
  return Array.from(
    { length: count },
    (_, index) => ({ folder, id: `asset-${index}` }) as unknown as IIngredient,
  );
}

function renderAction(selection: IIngredient[]) {
  render(
    <SelectionMoveAction
      onMoved={() => {
        library.selectionCleared = true;
      }}
      selectedIngredients={selection}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /move/i }));
}

describe('SelectionMoveAction', () => {
  beforeEach(() => {
    // cmdk scrolls the active item into view; jsdom has no layout.
    Element.prototype.scrollIntoView = vi.fn();
    library.failIds = new Set();
    library.filing = {};
    library.folders = [brand, pfp, nested];
    library.selectionCleared = false;
    library.toasts = [];
  });

  it('files the whole selection into the picked folder and clears the selection', async () => {
    const selection = assets(13);
    renderAction(selection);
    fireEvent.click(await screen.findByText('PFP'));

    await waitFor(() => expect(library.selectionCleared).toBe(true));
    expect(library.filing).toEqual(
      Object.fromEntries(selection.map(({ id }) => [id, 'folder-pfp'])),
    );
    expect(library.toasts).toEqual(['Moved 13 assets to PFP']);
  });

  it('offers nested folders and All assets to take the selection out of a folder', async () => {
    renderAction(assets(2, 'folder-pfp'));

    expect(await screen.findByText('Headshots')).toBeTruthy();
    fireEvent.click(screen.getByText('All assets'));

    await waitFor(() => expect(library.selectionCleared).toBe(true));
    expect(library.filing).toEqual({ 'asset-0': null, 'asset-1': null });
  });

  it('reports a partial move and still clears the selection of what moved', async () => {
    library.failIds = new Set(['asset-1']);
    renderAction(assets(3));
    fireEvent.click(await screen.findByText('Brand'));

    await waitFor(() => expect(library.toasts).toHaveLength(1));
    expect(library.toasts[0]).toMatch(/^error: Moved 2, failed 1/);
    expect(library.filing).toEqual({
      'asset-0': 'folder-brand',
      'asset-2': 'folder-brand',
    });
    expect(library.selectionCleared).toBe(true);
  });

  it('keeps the selection when nothing moved', async () => {
    library.failIds = new Set(['asset-0', 'asset-1']);
    renderAction(assets(2));
    fireEvent.click(await screen.findByText('Brand'));

    await waitFor(() => expect(library.toasts).toHaveLength(1));
    expect(library.filing).toEqual({});
    expect(library.selectionCleared).toBe(false);
  });

  it('is disabled past the bulk limit', () => {
    render(
      <SelectionMoveAction
        selectedIngredients={assets(LIBRARY_BULK_TAG_LIMIT + 1)}
      />,
    );

    expect(
      (screen.getByRole('button', { name: /move/i }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});
