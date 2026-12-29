import { createMessageLog } from '@app-tests/message-log.fake';
import {
  AssetScope,
  IngredientCategory,
  IngredientFormat,
  ModalEnum,
  PageScope,
  WebSocketEventStatus,
} from '@genfeedai/contracts';
import { LIBRARY_ASSETS_REFRESH_EVENT } from '@genfeedai/contracts/constants';
import type {
  IFilters,
  IFolder,
  IIngredient,
  ILibraryAssetsRefreshDetail,
} from '@genfeedai/contracts/interfaces';
import type { IngredientsService } from '@genfeedai/services/content/ingredients.service';
import { WebSocketPaths } from '@genfeedai/utils/network/websocket.util';
import { act, renderHook } from '@testing-library/react';
import { type ReactElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useIngredientsActions } from '@/features/ingredients/hooks/use-ingredients-list/use-ingredients-actions';

interface ConfirmDialog {
  children?: unknown;
  confirmLabel?: string;
  label?: string;
  message?: string;
  onClose?: () => void;
  onConfirm: () => void | Promise<void>;
}

interface UploadDialog {
  category: string;
  onComplete: () => void;
  parentId?: string;
  parentModel?: string;
}

interface AssetMenuOptions {
  onArchived: (ingredient: IIngredient) => void;
  onReprompt: (ingredient: IIngredient) => Promise<void>;
  onUpdateParent: (
    ingredient: IIngredient,
    parentId: string | null,
  ) => Promise<void>;
}

type Row = Record<string, unknown> & { id: string };

/** The Library API, the socket and the dialogs, as this page meets them. */
const world = vi.hoisted(() => ({
  archived: [] as string[],
  confirm: null as ConfirmDialog | null,
  generated: [] as Array<{ kind: string; payload: unknown }>,
  isSocketReady: true,
  listeners: new Map<string, (event: { status: string }) => void>(),
  merged: [] as unknown[],
  openModals: [] as string[],
  postBatchFor: null as string | null,
  protectedIds: [] as string[],
  /** Return an error to have the API refuse an operation. */
  refuse: (_operation: string): unknown => null,
  rows: [] as Row[],
  /** What the delete warning says; `null` when the member backed out. */
  referenceWarning: undefined as string | null | undefined,
  trash: [] as string[],
  upload: null as UploadDialog | null,
  upscale: null as Record<string, unknown> | null,
  upscaled: [] as unknown[],
}));

const api = vi.hoisted(() => {
  const perform = async (operation: string) => {
    const refusal = await world.refuse(operation);
    if (refusal) throw refusal;
  };
  const split = (ids: string[]) => ({
    allowed: ids.filter((id) => !world.protectedIds.includes(id)),
    failed: ids.filter((id) => world.protectedIds.includes(id)),
  });
  const generate = (kind: string) => async (payload: unknown) => {
    await perform('generate');
    world.generated.push({ kind, payload });
    return { id: 'new-1' };
  };
  return {
    images: { post: generate('image') },
    ingredients: {
      bulkDelete: async ({ ids }: { ids: string[] }) => {
        await perform('bulkDelete');
        const { allowed, failed } = split(ids);
        world.trash.push(...allowed);
        return { deleted: allowed, failed, message: '' };
      },
      bulkRestore: async (ids: string[]) => {
        await perform('bulkRestore');
        const { allowed, failed } = split(ids);
        world.trash = world.trash.filter((id) => !allowed.includes(id));
        return { failed, restored: allowed };
      },
      delete: async (id: string) => {
        await perform('delete');
        if (world.trash.includes(id)) throw new Error('404');
        world.trash.push(id);
      },
      patch: async (id: string, changes: object) => {
        await perform('patch');
        Object.assign(world.rows.find((row) => row.id === id) ?? {}, changes);
      },
    },
    videos: {
      post: generate('video'),
      postMerge: async (request: unknown) => {
        await perform('merge');
        world.merged.push(request);
        return { id: 'merged-1' };
      },
    },
  };
});

// The asset menu has its own spec. This one hands each action to the page.
vi.mock(
  '@hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions',
  () => ({
    useIngredientActions: (options: AssetMenuOptions) => ({
      clearUpscaleConfirm: () => {
        world.upscale = null;
      },
      executeUpscale: async (selection: unknown) => {
        world.upscaled.push(selection);
      },
      handlers: {
        handleMarkArchived: async (ingredient: IIngredient) => {
          world.archived.push(ingredient.id);
          options.onArchived(ingredient);
        },
        handleReprompt: options.onReprompt,
        handleUpdateParent: options.onUpdateParent,
      },
      loadingStates: {},
      upscaleConfirmData: world.upscale,
    }),
  }),
);
vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({
    isReady: world.isSocketReady,
    subscribe: (path: string, listener: (event: object) => void) => {
      world.listeners.set(path, listener);
      return () => world.listeners.delete(path);
    },
  }),
}));
vi.mock(
  '@hooks/data/personas/use-character-reference-delete-warning/use-character-reference-delete-warning',
  () => ({
    useCharacterReferenceDeleteWarning: () => async (ids: string[]) =>
      world.referenceWarning && `${world.referenceWarning}: ${ids.join(', ')}`,
  }),
);
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () =>
    factory('token'),
}));
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useConfirmModal: () => ({
      openConfirm: (dialog: ConfirmDialog) => {
        world.confirm = dialog;
      },
    }),
    usePostModal: () => ({
      openPostBatchModal: ({ id }: IIngredient) => {
        world.postBatchFor = id;
      },
    }),
    useUploadModal: () => ({
      openUpload: (dialog: UploadDialog) => {
        world.upload = dialog;
      },
    }),
  }),
);
vi.mock('@genfeedai/services/content/ingredients.service', () => ({
  IngredientsService: { getInstance: () => api.ingredients },
}));
vi.mock('@genfeedai/services/ingredients/videos.service', () => ({
  VideosService: { getInstance: () => api.videos },
}));
vi.mock('@genfeedai/services/ingredients/images.service', () => ({
  ImagesService: { getInstance: () => api.images },
}));
vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('@helpers/ui/modal/modal.helper', () => ({
  openModal: (id: string) => {
    world.openModals.push(id);
  },
}));

const asset = (overrides: Partial<IIngredient> = {}): IIngredient =>
  ({
    category: IngredientCategory.VIDEO,
    id: 'ing-1',
    ...overrides,
  }) as IIngredient;
const folder = (id: string) => ({ id }) as IFolder;

/** What the sidebar heard, so it can count again without a list reload. */
let sidebarUpdates: ILibraryAssetsRefreshDetail[] = [];
const hearUpdate = (event: Event) =>
  sidebarUpdates.push(
    (event as CustomEvent<ILibraryAssetsRefreshDetail>).detail,
  );
const COUNTS_ONLY = { isListRefresh: false };

/**
 * The Library page: two assets on screen, of which `older` came from a later
 * page. Reloading the list brings back the first page only, so an action that
 * reloads by mistake loses `older`.
 */
function renderLibrary({
  first = {},
  query: startQuery = {},
  scope = PageScope.BRAND,
  search = '',
}: {
  first?: Partial<IIngredient>;
  query?: IFilters;
  scope?: PageScope;
  search?: string;
} = {}) {
  world.rows = [asset(first), asset({ id: 'older' })].map((row) => ({
    ...row,
  }));
  window.history.replaceState(null, '', `/library${search}`);
  const log = createMessageLog();
  const socketSubscriptionsRef = { current: [] as Array<() => void> };
  const view = renderHook(() => {
    const [ingredients, setIngredients] = useState<IIngredient[]>(() => [
      asset(first),
      asset({ id: 'older' }),
    ]);
    const [folders, setFolders] = useState('stale');
    const [query, setQuery] = useState<IFilters>(startQuery);
    const [selectedFolderId, setSelectedFolderId] = useState<
      string | undefined
    >(startQuery.folder ?? undefined);
    const actions = useIngredientsActions({
      brandId: 'brand-1',
      findAllFolders: async () => setFolders('reloaded'),
      findAllIngredientsByCategory: async (isRefreshing) => {
        if (isRefreshing) setIngredients([asset({ id: 'first-page' })]);
      },
      getBulkIngredientsService: async () =>
        api.ingredients as unknown as IngredientsService,
      ingredients,
      notificationsService: log.notificationsService,
      onConvertToVideo: () => undefined,
      pathname: '/library',
      query,
      router: {
        replace: (path: string) => window.history.replaceState(null, '', path),
      } as Parameters<typeof useIngredientsActions>[0]['router'],
      scope,
      searchParamsString: search.slice(1),
      selectedFolderId,
      setIngredients,
      setQuery,
      setSelectedFolderId,
      singularType: IngredientCategory.VIDEO,
      socketSubscriptionsRef,
      type: 'videos',
    });
    return { actions, folders, ingredients, query, selectedFolderId };
  });
  return {
    ...view,
    confirm: () => act(async () => world.confirm?.onConfirm()),
    ids: () => view.result.current.ingredients.map(({ id }) => id),
    messages: log.messages,
    run: async <T>(
      action: (
        actions: ReturnType<typeof useIngredientsActions>,
      ) => T | Promise<T>,
    ): Promise<T> => {
      let answer: T | undefined;
      await act(async () => {
        answer = await action(view.result.current.actions);
      });
      return answer as T;
    },
    select: (...ids: string[]) =>
      act(() => view.result.current.actions.setSelectedIngredientIds(ids)),
    selected: () => view.result.current.actions.selectedIngredientIds,
    socketSubscriptionsRef,
  };
}

describe('useIngredientsActions', () => {
  beforeEach(() => {
    Object.assign(world, {
      archived: [],
      confirm: null,
      generated: [],
      isSocketReady: true,
      merged: [],
      openModals: [],
      postBatchFor: null,
      protectedIds: [],
      referenceWarning: undefined,
      refuse: () => null,
      trash: [],
      upload: null,
      upscale: null,
      upscaled: [],
    });
    world.listeners.clear();
    sidebarUpdates = [];
    window.addEventListener(LIBRARY_ASSETS_REFRESH_EVENT, hearUpdate);
  });

  afterEach(() => {
    window.removeEventListener(LIBRARY_ASSETS_REFRESH_EVENT, hearUpdate);
    window.history.replaceState(null, '', '/');
  });

  describe('moving one asset to Trash', () => {
    it('asks first, then removes only that asset', async () => {
      const page = renderLibrary();

      await page.run((actions) => actions.handleDeleteIngredient(asset()));

      expect(world.confirm).toMatchObject({
        children: undefined,
        confirmLabel: 'Move to Trash',
        label: 'Move to Trash',
        message: 'Move this asset to Trash? You can restore it later.',
      });
      expect(world.trash).toEqual([]);

      await page.confirm();

      expect(world.trash).toEqual(['ing-1']);
      expect(page.ids()).toEqual(['older']);
      expect(page.messages).toEqual([
        ['success', 'Ingredient deleted successfully'],
      ]);
      expect(sidebarUpdates).toEqual([COUNTS_ONLY]);
    });

    it('names the characters that use the asset as a reference', async () => {
      world.referenceWarning = 'Reference for @character';
      const page = renderLibrary();

      await page.run((actions) => actions.handleDeleteIngredient(asset()));

      expect(world.confirm?.children).toBe('Reference for @character: ing-1');
    });

    it('asks nothing when the reference check was called off', async () => {
      world.referenceWarning = null;
      const page = renderLibrary();
      page.select('ing-1');

      await page.run((actions) => actions.handleDeleteIngredient(asset()));
      await page.run((actions) => actions.handleBulkDelete());

      expect(world.confirm).toBeNull();
    });

    it('keeps the asset when the delete fails, and can try again', async () => {
      const page = renderLibrary();
      await page.run((actions) => actions.handleDeleteIngredient(asset()));

      world.refuse = () => new Error('down');
      await page.confirm();
      expect(page.ids()).toEqual(['ing-1', 'older']);
      expect(page.messages).toEqual([['error', 'Failed to delete ingredient']]);
      expect(sidebarUpdates).toEqual([]);

      world.refuse = () => null;
      await page.confirm();
      expect(page.ids()).toEqual(['older']);
      expect(page.messages.at(-1)).toEqual([
        'success',
        'Ingredient deleted successfully',
      ]);
    });

    it('deletes once when confirmed twice in a row', async () => {
      let answer: () => void = () => undefined;
      world.refuse = () =>
        new Promise((resolve) => {
          answer = () => resolve(null);
        });
      const page = renderLibrary();
      await page.run((actions) => actions.handleDeleteIngredient(asset()));

      await act(async () => {
        void world.confirm?.onConfirm();
        void world.confirm?.onConfirm();
      });
      await act(async () => answer());

      expect(world.trash).toEqual(['ing-1']);
      expect(page.messages).toEqual([
        ['success', 'Ingredient deleted successfully'],
      ]);
    });
  });

  describe('the selection', () => {
    it('moves it to Trash after asking, keeping what could not be deleted', async () => {
      world.referenceWarning = 'Reference for @character';
      world.protectedIds = ['older'];
      const page = renderLibrary();
      page.select('ing-1', 'older');

      await page.run((actions) => actions.handleBulkDelete());
      expect(world.confirm).toMatchObject({
        children: 'Reference for @character: ing-1, older',
        label: 'Move 2 assets to Trash',
        message: 'Move 2 selected assets to Trash? You can restore them later.',
      });

      await page.confirm();
      expect(world.trash).toEqual(['ing-1']);
      expect(page.ids()).toEqual(['older']);
      expect(page.selected()).toEqual(['older']);
      expect(page.messages).toEqual([
        ['success', 'Successfully deleted 1 ingredient(s)'],
        [
          'error',
          'Failed to delete 1 ingredient(s). You may not have permission to delete them.',
        ],
      ]);
      expect(sidebarUpdates).toEqual([COUNTS_ONLY]);
    });

    it('mentions no failure when everything was deleted', async () => {
      const page = renderLibrary();
      page.select('ing-1');

      await page.run((actions) => actions.handleBulkDelete());
      await page.confirm();

      expect(world.trash).toEqual(['ing-1']);
      expect(page.messages).toEqual([
        ['success', 'Successfully deleted 1 ingredient(s)'],
      ]);
    });

    it('restores it from Trash, keeping what could not be restored', async () => {
      world.protectedIds = ['older'];
      const page = renderLibrary();
      world.trash = ['ing-1', 'older'];
      page.select('ing-1', 'older');

      await page.run((actions) => actions.handleBulkRestore());

      expect(world.trash).toEqual(['older']);
      expect(page.ids()).toEqual(['older']);
      expect(page.selected()).toEqual(['older']);
      expect(page.messages).toEqual([
        ['success', 'Restored 1 item(s) from Trash'],
        [
          'error',
          'Failed to restore 1 item(s). You may not have permission to restore them.',
        ],
      ]);
      expect(sidebarUpdates).toEqual([COUNTS_ONLY]);
    });

    it('stays as it was when a request fails', async () => {
      const page = renderLibrary();
      page.select('ing-1');
      await page.run((actions) => actions.handleBulkDelete());
      expect(world.confirm?.label).toBe('Move 1 asset to Trash');

      world.refuse = () => new Error('down');
      await page.confirm();
      await page.run((actions) => actions.handleBulkRestore());

      expect(page.selected()).toEqual(['ing-1']);
      expect(page.ids()).toEqual(['ing-1', 'older']);
      expect(page.messages).toEqual([
        ['error', 'Failed to delete selected ingredients'],
        ['error', 'Failed to restore selected items'],
      ]);
    });

    it('asks nothing when it is empty, and can be cleared', async () => {
      const page = renderLibrary();
      page.select('ing-1');
      await page.run((actions) => actions.handleClearSelection());
      expect(page.selected()).toEqual([]);

      await page.run((actions) => actions.handleBulkDelete());
      await page.run((actions) => actions.handleBulkRestore());

      expect(world.confirm).toBeNull();
      expect(page.messages).toEqual([]);
    });
  });

  describe('versions of an asset', () => {
    it('files an asset under its parent, or takes it out', async () => {
      const page = renderLibrary();

      await page.run((actions) =>
        actions.handleUpdateParent(asset(), 'parent-1'),
      );
      expect(world.rows[0].parent).toBe('parent-1');
      expect(page.result.current.ingredients).toEqual([
        asset({ parent: 'parent-1' }),
        asset({ id: 'older' }),
      ]);
      expect(sidebarUpdates).toEqual([COUNTS_ONLY]);

      await page.run((actions) => actions.handleUpdateParent(asset(), null));
      expect(world.rows[0].parent).toBeUndefined();
      expect(page.result.current.ingredients[0].parent).toBeUndefined();
    });

    it('shows the old parent when the change fails', async () => {
      const page = renderLibrary({ first: { parent: 'old-parent' } });
      world.refuse = () => new Error('down');

      await page.run((actions) =>
        actions.handleUpdateParent(asset({ parent: 'old-parent' }), 'parent-1'),
      );

      expect(page.result.current.ingredients[0].parent).toBe('old-parent');
      expect(page.messages).toEqual([
        ['error', 'Failed to update ingredient parent'],
      ]);
    });

    it('never makes an asset its own parent', async () => {
      const page = renderLibrary();

      await page.run((actions) => actions.handleUpdateParent(asset(), 'ing-1'));

      expect(world.rows[0].parent).toBeUndefined();
      expect(page.result.current.ingredients[0].parent).toBeUndefined();
    });
  });

  describe('folders', () => {
    it('opens a folder in the list and in the address, and leaves it again', async () => {
      const page = renderLibrary({ search: '?sort=new' });

      await page.run((actions) => actions.handleSelectFolder(folder('f-1')));
      expect(page.result.current).toMatchObject({
        query: { folder: 'f-1' },
        selectedFolderId: 'f-1',
      });
      expect(window.location.search).toBe('?sort=new&folder=f-1');

      await page.run((actions) => actions.handleSelectFolder(null));
      expect(page.result.current.query.folder).toBeUndefined();
      expect(page.result.current.selectedFolderId).toBeUndefined();
      expect(window.location.search).toBe('?sort=new');
    });

    it('moves an asset into a folder and keeps it in the full list', async () => {
      const page = renderLibrary();

      await page.run((actions) =>
        actions.handleFolderDrop(asset(), folder('f-1')),
      );

      expect(world.rows[0].folderId).toBe('f-1');
      expect(page.ids()).toEqual(['ing-1', 'older']);
      expect(page.result.current.ingredients[0].folder).toBe('f-1');
      expect(sidebarUpdates).toEqual([COUNTS_ONLY]);
    });

    it('takes a moved asset out of the folder on screen', async () => {
      const page = renderLibrary({ query: { folder: 'f-1' } });

      await page.run((actions) =>
        actions.handleFolderDrop(asset(), folder('f-2')),
      );

      expect(page.ids()).toEqual(['older']);
    });

    it('puts the asset back when the move fails', async () => {
      const first = { folder: 'old-folder' } as Partial<IIngredient>;
      const page = renderLibrary({ first });
      world.refuse = () => new Error('down');

      await page.run((actions) =>
        actions.handleFolderDrop(asset(first), folder('f-1')),
      );

      expect(page.result.current.ingredients[0].folder).toBe('old-folder');
      expect(page.messages).toEqual([
        ['error', 'Failed to move ingredient to folder'],
      ]);
      expect(sidebarUpdates).toEqual([]);
    });

    it('shows a new folder, and reloads the assets only when asked', async () => {
      const page = renderLibrary();
      await page.run((actions) => actions.handleCreateFolder());
      expect(world.openModals).toEqual([ModalEnum.FOLDER]);

      await page.run((actions) => actions.handleFolderModalConfirm());
      expect(page.result.current.folders).toBe('reloaded');
      expect(page.ids()).toEqual(['ing-1', 'older']);

      await page.run((actions) => actions.handleFolderModalConfirm(true));
      expect(page.ids()).toEqual(['first-page']);
    });
  });

  describe('dialogs', () => {
    it('opens the dialog that was asked for', async () => {
      const page = renderLibrary();
      const open = (modal: ModalEnum, ingredient?: IIngredient) =>
        page.run((actions) => actions.openIngredientModal(modal, ingredient));

      await open(ModalEnum.POST_BATCH, asset());
      expect(world.postBatchFor).toBe('ing-1');

      await open(ModalEnum.CONFIRM, asset());
      expect(world.confirm?.label).toBe('Move to Trash');

      await open(ModalEnum.FOLDER);
      expect(world.openModals).toEqual([ModalEnum.FOLDER]);
    });

    it.each([
      [PageScope.BRAND, 'brand-1', 'Brand'],
      [PageScope.SUPERADMIN, undefined, undefined],
    ])(
      'uploads for the right owner in scope %s, then reloads',
      async (scope, parentId, parentModel) => {
        const page = renderLibrary({ scope });

        await page.run((actions) =>
          actions.openIngredientModal(ModalEnum.UPLOAD),
        );
        expect(world.upload).toMatchObject({
          category: IngredientCategory.VIDEO,
          parentId,
          parentModel,
        });

        await act(async () => world.upload?.onComplete());
        expect(page.ids()).toEqual(['first-page']);
      },
    );

    it('upscales with the settings chosen in the dialog', async () => {
      world.upscale = {
        cost: 1200,
        ingredient: asset(),
        videoModelOptions: [
          {
            cost: 1200,
            fps: [30, 60],
            key: 'upscaler',
            label: 'Upscaler',
            resolutions: ['1080p', '4k'],
          },
        ],
      };
      renderLibrary();

      expect(world.confirm).toMatchObject({
        confirmLabel: 'Upscale',
        label: 'Confirm Upscale',
        message: expect.stringContaining('source video remains unchanged'),
      });
      await act(async () => world.confirm?.onConfirm());
      expect(world.upscaled).toEqual([
        expect.objectContaining({ model: 'upscaler' }),
      ]);

      const chosen = {
        cost: 1200,
        model: 'upscaler',
        targetFps: 60,
        targetResolution: '4k',
      };
      const controls = world.confirm?.children as ReactElement<{
        onChange: (selection: object) => void;
        videoId: string;
      }>;
      expect(controls.props.videoId).toBe('ing-1');
      controls.props.onChange(chosen);
      await act(async () => world.confirm?.onConfirm());
      expect(world.upscaled.at(-1)).toEqual(chosen);

      world.confirm?.onClose?.();
      expect(world.upscale).toBeNull();
    });

    it('opens the lightbox on the chosen asset only', async () => {
      const page = renderLibrary();
      const media = page.result.current.ingredients;

      expect(
        await page.run((actions) =>
          actions.openLightboxForIngredient(asset({ id: 'missing' }), media),
        ),
      ).toBe(false);
      expect(page.result.current.actions.lightboxOpen).toBe(false);

      expect(
        await page.run((actions) =>
          actions.openLightboxForIngredient(media[1], media),
        ),
      ).toBe(true);
      expect(page.result.current.actions).toMatchObject({
        lightboxIndex: 1,
        lightboxOpen: true,
      });

      await page.run((actions) => actions.closeLightbox());
      expect(page.result.current.actions.lightboxOpen).toBe(false);
    });
  });

  describe('merging videos', () => {
    const mergedPath = WebSocketPaths.video('merged-1');
    const merge = async (page: ReturnType<typeof renderLibrary>) => {
      page.select('ing-1', 'older');
      await page.run((actions) => actions.handleMerge());
    };

    it.each([
      [
        WebSocketEventStatus.COMPLETED,
        'success',
        'Videos merged successfully!',
      ],
      [WebSocketEventStatus.FAILED, 'error', 'Video merge failed'],
    ])(
      'shows the merge as running until the server says %s',
      async (status, tone, message) => {
        const page = renderLibrary();

        await merge(page);
        expect(world.merged).toEqual([
          { category: IngredientCategory.VIDEO, ids: ['ing-1', 'older'] },
        ]);
        expect(page.result.current.actions.isMerging).toBe(true);
        expect(page.selected()).toEqual([]);
        expect(page.socketSubscriptionsRef.current).toHaveLength(1);
        expect(page.messages).toEqual([]);

        await act(async () => world.listeners.get(mergedPath)?.({ status }));
        expect(page.messages).toEqual([[tone, message]]);
        expect(page.result.current.actions.isMerging).toBe(false);
        expect(world.listeners.size).toBe(0);
        expect(page.socketSubscriptionsRef.current).toEqual([]);
      },
    );

    it('keeps the selection when the merge is refused', async () => {
      world.refuse = () => new Error('down');
      const page = renderLibrary();

      await merge(page);

      expect(page.messages).toEqual([['error', 'Failed to merge videos']]);
      expect(page.selected()).toEqual(['ing-1', 'older']);
      expect(page.result.current.actions.isMerging).toBe(false);
    });

    it('needs two videos', async () => {
      const page = renderLibrary();
      page.select('ing-1');

      await page.run((actions) => actions.handleMerge());

      expect(world.merged).toEqual([]);
      expect(page.selected()).toEqual(['ing-1']);
    });
  });

  describe('keeping the list current', () => {
    it('shows a new scope on its asset, or reloads without one', async () => {
      const page = renderLibrary();

      await page.run((actions) =>
        actions.handleScopeChange(AssetScope.ORGANIZATION, asset()),
      );
      expect(page.result.current.ingredients).toEqual([
        asset({ scope: AssetScope.ORGANIZATION }),
        asset({ id: 'older' }),
      ]);

      await page.run((actions) =>
        actions.handleScopeChange(AssetScope.ORGANIZATION),
      );
      expect(page.ids()).toEqual(['first-page']);
    });

    it('removes only the archived asset', async () => {
      const page = renderLibrary();

      await page.run((actions) => actions.handleArchiveIngredient(asset()));

      expect(world.archived).toEqual(['ing-1']);
      expect(page.ids()).toEqual(['older']);
      expect(sidebarUpdates).toEqual([COUNTS_ONLY]);
    });

    it('has the sidebar count again after a refresh', async () => {
      const page = renderLibrary();

      await page.run((actions) => actions.handleRefresh(true));

      expect(page.ids()).toEqual(['first-page']);
      expect(sidebarUpdates).toEqual([COUNTS_ONLY]);
    });
  });

  describe('running a prompt again', () => {
    const reprompt = (
      page: ReturnType<typeof renderLibrary>,
      ingredient: Partial<IIngredient>,
    ) => page.run((actions) => actions.handleReprompt(asset(ingredient)));

    it('generates an image with the same prompt, model and size', async () => {
      const page = renderLibrary();
      const settings = {
        category: IngredientCategory.IMAGE,
        format: IngredientFormat.SQUARE,
        height: 1024,
        text: 'a neon cityscape at night',
        width: 1024,
      };

      await reprompt(page, { ...settings, modelUsed: 'flux-schnell' });

      expect(world.generated).toEqual([
        { kind: 'image', payload: { ...settings, model: 'flux-schnell' } },
      ]);
      expect(page.messages).toEqual([['success', 'Reprompt started']]);
      expect(page.ids()).toEqual(['first-page']);
    });

    it('falls back to the size and prompt recorded with a video', async () => {
      await reprompt(renderLibrary(), {
        metadataHeight: 720,
        metadataWidth: 1280,
        modelUsed: 'p-video',
        promptText: 'a drone shot of the coastline',
      });

      expect(world.generated).toEqual([
        {
          kind: 'video',
          payload: {
            category: IngredientCategory.VIDEO,
            format: undefined,
            height: 720,
            model: 'p-video',
            text: 'a drone shot of the coastline',
            width: 1280,
          },
        },
      ]);
    });

    it.each([
      [
        { promptText: '   ' },
        'No prompt available to reprompt this ingredient',
      ],
      [
        { category: IngredientCategory.MUSIC, text: 'a waltz' },
        'Reprompt is only available for images and videos',
      ],
    ])('explains why it cannot (%j)', async (ingredient, message) => {
      const page = renderLibrary();

      await reprompt(page, ingredient);

      expect(world.generated).toEqual([]);
      expect(page.messages).toEqual([['warning', message]]);
      expect(page.ids()).toEqual(['ing-1', 'older']);
    });

    it('says so when the generation is refused', async () => {
      world.refuse = () => new Error('down');
      const page = renderLibrary();

      await reprompt(page, { text: 'a neon cityscape at night' });

      expect(page.messages).toEqual([
        ['error', 'Failed to reprompt ingredient'],
      ]);
    });
  });
});
