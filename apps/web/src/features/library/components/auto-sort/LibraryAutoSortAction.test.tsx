import type {
  ILibraryAutoSortApplyGroup,
  ILibraryAutoSortApplyResult,
  ILibraryAutoSortSuggestion,
  ILibraryAutoSortUndoRequest,
} from '@genfeedai/contracts/api-types/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LibraryAutoSortAction from './LibraryAutoSortAction';

/**
 * In-memory auto-sort: the suggestion the server returns, what apply and undo
 * were sent, and the toasts the member saw (with the Undo action, if any).
 */
const server = vi.hoisted(() => ({
  applyCalls: [] as ILibraryAutoSortApplyGroup[][],
  suggestion: null as ILibraryAutoSortSuggestion | null,
  toasts: [] as Array<{ message: string; onAction?: () => void }>,
  undoCalls: [] as ILibraryAutoSortUndoRequest[],
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@services/core/notifications.service', () => {
  const push = (message: string, options?: { onAction?: () => void }) =>
    server.toasts.push({ message, onAction: options?.onAction });
  return {
    NotificationsService: {
      getInstance: () => ({
        error: (message: string) => push(`error: ${message}`),
        info: push,
        success: push,
      }),
    },
  };
});

vi.mock('@/features/library/hooks/use-library-auto-sort', () => ({
  useLibraryAutoSort: () => ({
    apply: async (
      groups: ILibraryAutoSortApplyGroup[],
    ): Promise<ILibraryAutoSortApplyResult> => {
      server.applyCalls.push(groups);
      return {
        createdFolderIds: ['folder-people'],
        moves: groups.map((group) => ({
          folderId: group.folderId ?? 'folder-people',
          ingredientIds: group.ingredientIds,
        })),
        skippedIds: [],
      };
    },
    isApplying: false,
    isSuggesting: false,
    suggest: async () => server.suggestion,
    undo: async (request: ILibraryAutoSortUndoRequest) => {
      server.undoCalls.push(request);
      return {
        removedFolderIds: request.createdFolderIds,
        restoredIds: request.moves.flatMap((move) => move.ingredientIds),
      };
    },
  }),
}));

function item(id: string, reason: string) {
  return {
    confidence: 0.9,
    id,
    kind: 'product' as const,
    reason,
    source: 'vision' as const,
    thumbnailUrl: null,
  };
}

const SUGGESTION: ILibraryAutoSortSuggestion = {
  creditsCharged: 3,
  groups: [
    {
      folderId: 'folder-products',
      folderLabel: 'Products',
      items: [
        item('bottle', 'A bottle on white'),
        item('box', 'A box on white'),
      ],
      kind: 'product',
    },
    {
      folderId: null,
      folderLabel: 'People',
      items: [item('selfie', 'A selfie in a car')],
      kind: 'person',
    },
  ],
  remaining: 5,
  unsorted: [item('blur', 'Too blurry to tell')],
};

async function openReview() {
  render(<LibraryAutoSortAction />);
  fireEvent.click(screen.getByRole('button', { name: /auto-sort/i }));
  await screen.findByRole('dialog');
}

describe('LibraryAutoSortAction', () => {
  beforeEach(() => {
    server.applyCalls = [];
    server.suggestion = SUGGESTION;
    server.toasts = [];
    server.undoCalls = [];
  });

  it('shows the suggested folders without a credit number', async () => {
    await openReview();
    expect(screen.getByDisplayValue('Products')).toBeTruthy();
    expect(screen.getByDisplayValue('People')).toBeTruthy();
    const text = screen.getByRole('dialog').textContent;
    expect(text).toContain('5 more images next time');
    expect(text).not.toContain('credits');
    expect(text).toContain('1 image stays unfiled');
  });

  it('files only the images the member kept, into the folders they named', async () => {
    await openReview();
    fireEvent.click(screen.getByRole('button', { name: 'A box on white' }));
    fireEvent.change(screen.getByDisplayValue('People'), {
      target: { value: 'Creators' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'File 2 images' }));

    await waitFor(() => expect(server.applyCalls).toHaveLength(1));
    expect(server.applyCalls[0]).toEqual([
      { folderId: 'folder-products', ingredientIds: ['bottle'] },
      { ingredientIds: ['selfie'], label: 'Creators' },
    ]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(server.toasts[0]?.message).toBe('Filed 2 images into 2 folders');
  });

  it('undoes the sort from the toast with what apply returned', async () => {
    await openReview();
    fireEvent.click(screen.getByRole('button', { name: 'File 3 images' }));
    await waitFor(() => expect(server.toasts).toHaveLength(1));

    server.toasts[0]?.onAction?.();

    await waitFor(() => expect(server.undoCalls).toHaveLength(1));
    expect(server.undoCalls[0]).toEqual({
      createdFolderIds: ['folder-people'],
      moves: [
        { folderId: 'folder-products', ingredientIds: ['bottle', 'box'] },
        { folderId: 'folder-people', ingredientIds: ['selfie'] },
      ],
    });
    await waitFor(() =>
      expect(server.toasts[1]?.message).toBe('Returned 3 images to unfiled'),
    );
  });

  it('will not file a group whose folder name was cleared', async () => {
    await openReview();
    fireEvent.change(screen.getByDisplayValue('People'), {
      target: { value: ' ' },
    });
    const apply = screen.getByRole('button', { name: 'File 3 images' });
    expect(apply.hasAttribute('disabled')).toBe(true);
  });

  it('closes and says so when no folders could be suggested', async () => {
    server.suggestion = null;
    render(<LibraryAutoSortAction />);
    fireEvent.click(screen.getByRole('button', { name: /auto-sort/i }));

    await waitFor(() =>
      expect(server.toasts[0]?.message).toBe(
        'error: Folders could not be suggested. Check your credits and try again.',
      ),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
