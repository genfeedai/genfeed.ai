import { LIBRARY_BULK_MOVE_LIMIT } from '@genfeedai/contracts/constants';
import type {
  IIngredient,
  ILibraryAssetMoveResult,
  ILibraryAssetMoveTargetOrganization,
} from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SelectionBrandMoveAction from './SelectionBrandMoveAction';

/**
 * In-memory Library: which brand each asset belongs to, the assets the server
 * refuses (a post uses them), the toasts the member saw, and whether the
 * selection was cleared.
 */
const library = vi.hoisted(() => ({
  brandOf: {} as Record<string, string>,
  isMoveFailing: false,
  moveCalls: [] as Array<{ ids: string[]; targetBrandId: string }>,
  organizations: [] as ILibraryAssetMoveTargetOrganization[],
  refusedIds: new Set<string>(),
  selectionCleared: false,
  toasts: [] as string[],
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: 'brand-shipshitshow' }),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: (message: string) => library.toasts.push(`error: ${message}`),
      success: (message: string) => library.toasts.push(message),
    }),
  },
}));

vi.mock('@/features/library/hooks/use-library-brand-move', () => ({
  useLibraryBrandMove: () => ({
    hasTargetsError: false,
    isLoadingTargets: false,
    isMoving: false,
    loadTargets: async () => undefined,
    moveToBrand: async (
      ids: string[],
      targetBrandId: string,
    ): Promise<ILibraryAssetMoveResult | null> => {
      library.moveCalls.push({ ids, targetBrandId });
      if (library.isMoveFailing) {
        return null;
      }
      const result: ILibraryAssetMoveResult = {
        moved: [],
        refused: [],
        targetBrandId,
        targetOrganizationId: 'org-target',
      };
      for (const id of ids) {
        if (library.refusedIds.has(id)) {
          result.refused.push({ id, reason: 'used_by_post' });
        } else {
          library.brandOf[id] = targetBrandId;
          result.moved.push({
            brandId: targetBrandId,
            droppedTagIds: [],
            folderId: null,
            id,
            isCharacterCleared: false,
            organizationId: 'org-target',
          });
        }
      }
      return result;
    },
    organizations: library.organizations,
  }),
}));

function assets(count: number): IIngredient[] {
  return Array.from(
    { length: count },
    (_, index) => ({ id: `asset-${index}` }) as unknown as IIngredient,
  );
}

function renderAction(selection: IIngredient[]) {
  render(
    <SelectionBrandMoveAction
      onMoved={() => {
        library.selectionCleared = true;
      }}
      selectedIngredients={selection}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /move to brand/i }));
}

describe('SelectionBrandMoveAction', () => {
  beforeEach(() => {
    // cmdk scrolls the active item into view; jsdom has no layout.
    Element.prototype.scrollIntoView = vi.fn();
    library.brandOf = {};
    library.isMoveFailing = false;
    library.moveCalls = [];
    library.organizations.splice(
      0,
      library.organizations.length,
      {
        brands: [{ id: 'brand-shipshitshow', label: 'shipshitshow' }],
        id: 'org-shipshitdev',
        label: 'shipshit.dev',
        slug: 'shipshitdev',
      },
      {
        brands: [
          { id: 'brand-genfeed', label: 'Genfeed' },
          { id: 'brand-vincent', label: 'Vincent' },
        ],
        id: 'org-genfeedai',
        label: 'Genfeed.ai',
        slug: 'genfeedai',
      },
    );
    library.refusedIds = new Set();
    library.selectionCleared = false;
    library.toasts = [];
  });

  it('lists the brands of every organization under its own heading', async () => {
    renderAction(assets(2));

    expect(await screen.findByText('shipshit.dev')).toBeTruthy();
    expect(screen.getByText('Genfeed.ai')).toBeTruthy();
    for (const label of ['shipshitshow', 'Genfeed', 'Vincent']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
  });

  it('says so when there is no brand to move to', async () => {
    library.organizations.splice(0);

    renderAction(assets(1));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'There is no brand you can move assets to.',
    );
  });

  it('asks to confirm, then moves the whole selection to the picked brand of another organization', async () => {
    const selection = assets(3);
    renderAction(selection);
    fireEvent.click(await screen.findByText('Vincent'));

    expect(
      screen.getByText('Move 3 assets to Vincent (Genfeed.ai)?'),
    ).toBeTruthy();
    expect(library.moveCalls).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));

    await waitFor(() => expect(library.selectionCleared).toBe(true));
    expect(library.moveCalls).toEqual([
      {
        ids: ['asset-0', 'asset-1', 'asset-2'],
        targetBrandId: 'brand-vincent',
      },
    ]);
    expect(library.brandOf).toEqual(
      Object.fromEntries(selection.map(({ id }) => [id, 'brand-vincent'])),
    );
    expect(library.toasts).toEqual(['Moved 3 assets to Vincent (Genfeed.ai)']);
  });

  it('moves nothing when the member cancels the confirmation', async () => {
    renderAction(assets(2));
    fireEvent.click(await screen.findByText('Vincent'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(await screen.findByText('Genfeed')).toBeTruthy();
    expect(library.moveCalls).toEqual([]);
    expect(library.selectionCleared).toBe(false);
  });

  it('reports the assets the server refused and clears the selection of what moved', async () => {
    library.refusedIds = new Set(['asset-1']);
    renderAction(assets(3));
    fireEvent.click(await screen.findByText('Genfeed'));
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));

    await waitFor(() => expect(library.toasts).toHaveLength(1));
    expect(library.toasts[0]).toMatch(
      /^error: Moved 2 to Genfeed \(Genfeed\.ai\)\. 1 stayed/,
    );
    expect(library.brandOf).toEqual({
      'asset-0': 'brand-genfeed',
      'asset-2': 'brand-genfeed',
    });
    expect(library.selectionCleared).toBe(true);
  });

  it('keeps the selection when nothing moved', async () => {
    library.refusedIds = new Set(['asset-0', 'asset-1']);
    renderAction(assets(2));
    fireEvent.click(await screen.findByText('Vincent'));
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));

    await waitFor(() => expect(library.toasts).toHaveLength(1));
    expect(library.brandOf).toEqual({});
    expect(library.selectionCleared).toBe(false);
  });

  it('says so when the move fails', async () => {
    library.isMoveFailing = true;
    renderAction(assets(1));
    fireEvent.click(await screen.findByText('Vincent'));
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));

    await waitFor(() =>
      expect(library.toasts).toEqual(['error: Nothing was moved. Try again.']),
    );
    expect(library.selectionCleared).toBe(false);
  });

  it('is disabled past the bulk limit', () => {
    render(
      <SelectionBrandMoveAction
        selectedIngredients={assets(LIBRARY_BULK_MOVE_LIMIT + 1)}
      />,
    );

    expect(
      (
        screen.getByRole('button', {
          name: /move to brand/i,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});
