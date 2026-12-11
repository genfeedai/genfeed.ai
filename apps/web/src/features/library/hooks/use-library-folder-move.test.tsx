import type { IFolder } from '@genfeedai/contracts/interfaces';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type LibraryFolderMoveOutcome,
  useLibraryFolderMove,
} from './use-library-folder-move';

const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  failIds: new Set<string>(),
  moveToFolder: vi.fn(),
  success: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ moveToFolder: mocks.moveToFolder }),
}));

vi.mock('@services/content/ingredients.service', () => ({
  IngredientsService: { getInstance: vi.fn() },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.error, success: mocks.success }),
  },
}));

const pfp = { id: 'folder-pfp', label: 'PFP' } as IFolder;

describe('useLibraryFolderMove', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.failIds.clear();
    mocks.moveToFolder.mockImplementation(async (id: string) => {
      if (mocks.failIds.has(id)) {
        throw new Error('forbidden');
      }
    });
  });

  it('files every selected asset into the folder and refreshes the Library', async () => {
    const refresh = vi.fn();
    window.addEventListener('library:assets-refresh', refresh);
    const ids = Array.from({ length: 13 }, (_, index) => `asset-${index}`);
    const { result } = renderHook(() => useLibraryFolderMove());

    let outcome: LibraryFolderMoveOutcome | undefined;
    await act(async () => {
      outcome = await result.current.moveToFolder(ids, pfp);
    });

    expect(outcome).toEqual({ failed: 0, moved: 13 });
    expect(mocks.moveToFolder.mock.calls.map(([id]) => id).sort()).toEqual(
      [...ids].sort(),
    );
    expect(
      mocks.moveToFolder.mock.calls.every(
        ([, folderId]) => folderId === 'folder-pfp',
      ),
    ).toBe(true);
    expect(mocks.success).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    window.removeEventListener('library:assets-refresh', refresh);
  });

  it('takes assets out of their folder when the destination is All assets', async () => {
    const { result } = renderHook(() => useLibraryFolderMove());

    await act(async () => {
      await result.current.moveToFolder(['asset-1'], null);
    });

    expect(mocks.moveToFolder).toHaveBeenCalledWith('asset-1', null);
  });

  it('reports a partial move and still refreshes what did move', async () => {
    mocks.failIds.add('asset-2');
    const refresh = vi.fn();
    window.addEventListener('library:assets-refresh', refresh);
    const { result } = renderHook(() => useLibraryFolderMove());

    let outcome: LibraryFolderMoveOutcome | undefined;
    await act(async () => {
      outcome = await result.current.moveToFolder(
        ['asset-1', 'asset-2', 'asset-3'],
        pfp,
      );
    });

    expect(outcome).toEqual({ failed: 1, moved: 2 });
    expect(mocks.error).toHaveBeenCalledTimes(1);
    expect(mocks.success).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(1);
    window.removeEventListener('library:assets-refresh', refresh);
  });
});
