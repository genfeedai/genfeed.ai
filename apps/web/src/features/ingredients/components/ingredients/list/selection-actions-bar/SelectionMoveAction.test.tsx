import { LIBRARY_BULK_TAG_LIMIT } from '@genfeedai/contracts/constants';
import type { IFolder, IIngredient } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SelectionMoveAction from './SelectionMoveAction';

const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  folders: [] as IFolder[],
  moveToFolder: vi.fn(),
  success: vi.fn(),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.error, success: mocks.success }),
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@/features/library/hooks/use-library-folders', () => ({
  useLibraryFolders: () => ({ folders: mocks.folders, isLoading: false }),
}));

vi.mock('@/features/library/hooks/use-library-folder-move', () => ({
  useLibraryFolderMove: () => ({
    isMoving: false,
    moveToFolder: mocks.moveToFolder,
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

describe('SelectionMoveAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // cmdk scrolls the active item into view; jsdom has no layout.
    Element.prototype.scrollIntoView = vi.fn();
    mocks.folders = [brand, pfp, nested];
    mocks.moveToFolder.mockResolvedValue({ failed: 0, moved: 13 });
  });

  it('moves the whole selection into the picked folder and clears the selection', async () => {
    const onMoved = vi.fn();
    render(
      <SelectionMoveAction
        onMoved={onMoved}
        selectedIngredients={assets(13)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /move/i }));
    fireEvent.click(await screen.findByText('PFP'));

    await waitFor(() => expect(onMoved).toHaveBeenCalledTimes(1));
    expect(mocks.success).toHaveBeenCalledWith('Moved 13 assets to PFP');
    expect(mocks.moveToFolder).toHaveBeenCalledWith(
      assets(13).map((asset) => asset.id),
      pfp,
    );
  });

  it('offers nested folders and All assets to take the selection out of a folder', async () => {
    render(
      <SelectionMoveAction selectedIngredients={assets(2, 'folder-pfp')} />,
    );

    fireEvent.click(screen.getByRole('button', { name: /move/i }));

    expect(await screen.findByText('Headshots')).toBeTruthy();
    fireEvent.click(screen.getByText('All assets'));

    await waitFor(() =>
      expect(mocks.moveToFolder).toHaveBeenCalledWith(
        ['asset-0', 'asset-1'],
        null,
      ),
    );
  });

  it('keeps the selection when nothing moved', async () => {
    mocks.moveToFolder.mockResolvedValue({ failed: 2, moved: 0 });
    const onMoved = vi.fn();
    render(
      <SelectionMoveAction onMoved={onMoved} selectedIngredients={assets(2)} />,
    );

    fireEvent.click(screen.getByRole('button', { name: /move/i }));
    fireEvent.click(await screen.findByText('Brand'));

    await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1));
    expect(mocks.success).not.toHaveBeenCalled();
    expect(onMoved).not.toHaveBeenCalled();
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
