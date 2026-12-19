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
  IFolder,
  IIngredient,
  ILibraryAssetsRefreshDetail,
} from '@genfeedai/contracts/interfaces';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useIngredientsActions } from '@/features/ingredients/hooks/use-ingredients-list/use-ingredients-actions';

interface ConfirmOptions {
  children?: unknown;
  confirmLabel?: string;
  label?: string;
  message?: string;
  onClose?: () => void;
  onConfirm: () => void | Promise<void>;
}

interface IngredientActionsOptions {
  onArchived: (item: IIngredient) => void;
  onConvertToVideo: (ingredient: IIngredient) => void;
  onDeleteIngredient: (ingredient: IIngredient) => void;
  onPublishIngredient: (ingredient: IIngredient) => void;
  onRefresh: () => void;
  onReprompt: (ingredient: IIngredient) => void | Promise<void>;
  onSeeDetails: (ingredient: IIngredient) => void;
  onUpdateParent: (
    ingredient: IIngredient,
    parentId: string | null,
  ) => Promise<void>;
}

function expectSidebarRefreshWithoutListFetch(events: Event[]): void {
  expect(events).toHaveLength(1);
  expect(events[0]).toBeInstanceOf(CustomEvent);
  const detail = (events[0] as CustomEvent<ILibraryAssetsRefreshDetail>).detail;
  expect(detail).toEqual({ isListRefresh: false });
}

const {
  ingredientActionsHandlers,
  ingredientActionsState,
  mockClearUpscaleConfirm,
  mockExecuteUpscale,
  mockOpenConfirm,
  mockOpenModal,
  mockOpenPostBatchModal,
  mockOpenUpload,
  mockSubscribe,
  socketManagerState,
} = vi.hoisted(() => ({
  ingredientActionsHandlers: {
    handleCopyPrompt: vi.fn(),
    handleGenerateCaptions: vi.fn(),
    handleMarkArchived: vi.fn(),
    handleMirror: vi.fn(),
    handlePortrait: vi.fn(),
    handleReprompt: vi.fn(),
    handleReverse: vi.fn(),
    handleUpdateParent: vi.fn(),
  },
  ingredientActionsState: {
    lastOptions: null as IngredientActionsOptions | null,
    upscaleConfirmData: null as {
      cost: number;
      ingredient?: { category: IngredientCategory };
      modelKey?: string;
      videoModelOptions?: Array<{
        cost: number;
        fps: number[];
        key: string;
        label: string;
        resolutions: string[];
      }>;
    } | null,
  },
  mockClearUpscaleConfirm: vi.fn(),
  mockExecuteUpscale: vi.fn(),
  mockOpenConfirm: vi.fn(),
  mockOpenModal: vi.fn(),
  mockOpenPostBatchModal: vi.fn(),
  mockOpenUpload: vi.fn(),
  mockSubscribe: vi.fn(),
  socketManagerState: { isReady: true },
}));

vi.mock(
  '@hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions',
  () => {
    const fn = vi.fn((options: IngredientActionsOptions) => {
      ingredientActionsState.lastOptions = options;
      return {
        clearUpscaleConfirm: mockClearUpscaleConfirm,
        executeUpscale: mockExecuteUpscale,
        handlers: ingredientActionsHandlers,
        loadingStates: {
          isGeneratingCaptions: false,
          isMirroring: false,
          isPortraiting: false,
          isReversing: false,
        },
        upscaleConfirmData: ingredientActionsState.upscaleConfirmData,
      };
    });
    return { default: fn, useIngredientActions: fn };
  },
);

vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: vi.fn(() => ({
    isReady: socketManagerState.isReady,
    subscribe: mockSubscribe,
  })),
}));

const {
  mockImagesPost,
  mockImagesServiceInstance,
  mockIngredientsServiceDelete,
  mockIngredientsServiceInstance,
  mockPostMerge,
  mockVideosPost,
  mockVideosServiceInstance,
} = vi.hoisted(() => {
  const mockIngredientsServiceDelete = vi.fn();
  const mockPostMerge = vi.fn();
  const mockVideosPost = vi.fn();
  const mockImagesPost = vi.fn();

  return {
    mockImagesPost,
    mockImagesServiceInstance: { post: mockImagesPost },
    mockIngredientsServiceDelete,
    mockIngredientsServiceInstance: { delete: mockIngredientsServiceDelete },
    mockPostMerge,
    mockVideosPost,
    mockVideosServiceInstance: {
      post: mockVideosPost,
      postMerge: mockPostMerge,
    },
  };
});

const mockGetCharacterReferenceWarning = vi.fn();
const mockBulkPatch = vi.fn();
const mockBulkDelete = vi.fn();
const mockBulkRestore = vi.fn();

vi.mock(
  '@hooks/data/personas/use-character-reference-delete-warning/use-character-reference-delete-warning',
  () => ({
    useCharacterReferenceDeleteWarning: () => mockGetCharacterReferenceWarning,
  }),
);

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: vi.fn(
    (factory: (token: string) => unknown) => async () => factory('mock-token'),
  ),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useConfirmModal: vi.fn(() => ({ openConfirm: mockOpenConfirm })),
    usePostModal: vi.fn(() => ({
      openPostBatchModal: mockOpenPostBatchModal,
    })),
    useUploadModal: vi.fn(() => ({ openUpload: mockOpenUpload })),
  }),
);

vi.mock('@genfeedai/services/content/ingredients.service', () => ({
  IngredientsService: {
    getInstance: vi.fn(() => mockIngredientsServiceInstance),
  },
}));

vi.mock('@genfeedai/services/ingredients/videos.service', () => ({
  VideosService: { getInstance: vi.fn(() => mockVideosServiceInstance) },
}));

vi.mock('@genfeedai/services/ingredients/images.service', () => ({
  ImagesService: { getInstance: vi.fn(() => mockImagesServiceInstance) },
}));

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock('@helpers/formatting/format/format.helper', () => ({
  formatNumberWithCommas: vi.fn((n: number) => String(n)),
}));

vi.mock('@helpers/ui/modal/modal.helper', () => ({
  openModal: (...args: unknown[]) => mockOpenModal(...args),
}));

vi.mock('@genfeedai/utils/network/websocket.util', () => ({
  WebSocketPaths: {
    video: (id: string) => `/ws/videos/${id}`,
  },
}));

function createIngredient(overrides: Partial<IIngredient> = {}): IIngredient {
  return {
    category: IngredientCategory.VIDEO,
    id: 'ing-1',
    ...overrides,
  } as unknown as IIngredient;
}

describe('useIngredientsActions', () => {
  const mockSetIngredients = vi.fn();
  const mockSetQuery = vi.fn();
  const mockSetSelectedFolderId = vi.fn();
  const mockFindAll = vi.fn().mockResolvedValue(undefined);
  const mockFindAllFolders = vi.fn().mockResolvedValue(undefined);
  const mockRouterReplace = vi.fn();
  const mockGetBulkService = vi.fn();
  const mockNotificationsService = {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
  };
  const socketSubscriptionsRef = { current: [] as Array<() => void> };
  const mockOnConvertToVideo = vi.fn();

  const baseProps = {
    brandId: 'brand-1',
    findAllFolders: mockFindAllFolders,
    findAllIngredientsByCategory: mockFindAll,
    formatFilter: undefined,
    getBulkIngredientsService: mockGetBulkService,
    ingredients: [],
    notificationsService: mockNotificationsService as never,
    onConvertToVideo: mockOnConvertToVideo,
    pathname: '/manager/ingredients',
    query: {},
    router: { push: vi.fn(), replace: mockRouterReplace } as never,
    scope: PageScope.BRAND,
    searchParamsString: '',
    selectedFolderId: undefined,
    setIngredients: mockSetIngredients,
    setQuery: mockSetQuery,
    setSelectedFolderId: mockSetSelectedFolderId,
    singularType: IngredientCategory.VIDEO,
    socketSubscriptionsRef,
    type: 'videos',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCharacterReferenceWarning.mockResolvedValue(undefined);
    ingredientActionsState.lastOptions = null;
    ingredientActionsState.upscaleConfirmData = null;
    socketManagerState.isReady = true;
    socketSubscriptionsRef.current = [];
    mockGetBulkService.mockResolvedValue({
      bulkDelete: mockBulkDelete,
      bulkRestore: mockBulkRestore,
      patch: mockBulkPatch,
    });
    mockBulkDelete.mockResolvedValue({
      deleted: ['ing-1'],
      failed: [],
      message: 'Deleted',
    });
    mockBulkPatch.mockResolvedValue({});
    mockPostMerge.mockResolvedValue({ id: 'video-1' });
    mockIngredientsServiceDelete.mockResolvedValue(undefined);
    mockImagesPost.mockResolvedValue({ id: 'image-2' });
    mockVideosPost.mockResolvedValue({ id: 'video-2' });
    mockSubscribe.mockReturnValue(vi.fn());
  });

  it('returns required fields', () => {
    const { result } = renderHook(() => useIngredientsActions(baseProps));
    expect(result.current).toHaveProperty('selectedIngredientIds');
    expect(result.current).toHaveProperty('setSelectedIngredientIds');
    expect(result.current).toHaveProperty('handleDeleteIngredient');
    expect(result.current).toHaveProperty('handleBulkDelete');
    expect(result.current).toHaveProperty('handleClearSelection');
    expect(result.current).toHaveProperty('lightboxOpen');
    expect(result.current).toHaveProperty('openLightboxForIngredient');
    expect(result.current).toHaveProperty('handleRefresh');
    expect(result.current.selectedIngredientIds).toEqual([]);
    expect(result.current.lightboxOpen).toBe(false);
  });

  it('names the characters that use a deleted asset as a reference', async () => {
    mockGetCharacterReferenceWarning.mockResolvedValue(
      'Reference for @vincent',
    );
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    await act(async () => {
      await result.current.handleDeleteIngredient(createIngredient());
    });

    expect(mockGetCharacterReferenceWarning).toHaveBeenCalledWith(['ing-1']);
    const confirm = mockOpenConfirm.mock.calls[0][0] as ConfirmOptions;
    expect(confirm.children).toBe('Reference for @vincent');
    expect(confirm.message).toBe(
      'Move this asset to Trash? You can restore it later.',
    );
  });

  it('keeps the standard confirm when nothing uses the asset', async () => {
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    await act(async () => {
      await result.current.handleDeleteIngredient(createIngredient());
    });

    const confirm = mockOpenConfirm.mock.calls[0][0] as ConfirmOptions;
    expect(confirm.children).toBeUndefined();
    expect(confirm.label).toBe('Move to Trash');
  });

  it('confirms and deletes a single ingredient', async () => {
    const refreshEvents: Event[] = [];
    const recordRefresh = (event: Event) => {
      refreshEvents.push(event);
    };
    window.addEventListener(LIBRARY_ASSETS_REFRESH_EVENT, recordRefresh);
    const { result } = renderHook(() => useIngredientsActions(baseProps));
    const ingredient = createIngredient();

    await act(async () => {
      await result.current.handleDeleteIngredient(ingredient);
    });

    const confirm = mockOpenConfirm.mock.calls[0][0] as ConfirmOptions;
    expect(confirm.label).toBe('Move to Trash');
    expect(confirm.message).toBe(
      'Move this asset to Trash? You can restore it later.',
    );

    await act(async () => {
      await confirm.onConfirm();
    });

    expect(mockIngredientsServiceDelete).toHaveBeenCalledWith('ing-1');
    expect(mockNotificationsService.success).toHaveBeenCalledWith(
      'Ingredient deleted successfully',
    );
    const remaining = createIngredient({ id: 'older' });
    expect(
      mockSetIngredients.mock.calls[0][0]([createIngredient(), remaining]),
    ).toEqual([remaining]);
    expectSidebarRefreshWithoutListFetch(refreshEvents);
    window.removeEventListener(LIBRARY_ASSETS_REFRESH_EVENT, recordRefresh);
  });

  it('notifies when single-ingredient delete fails', async () => {
    const refreshEvents: Event[] = [];
    const recordRefresh = (event: Event) => {
      refreshEvents.push(event);
    };
    window.addEventListener(LIBRARY_ASSETS_REFRESH_EVENT, recordRefresh);
    mockIngredientsServiceDelete.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    await act(async () => {
      await result.current.handleDeleteIngredient(createIngredient());
    });

    const confirm = mockOpenConfirm.mock.calls[0][0] as ConfirmOptions;

    await act(async () => {
      await confirm.onConfirm();
    });

    expect(mockNotificationsService.error).toHaveBeenCalledWith(
      'Failed to delete ingredient',
    );
    expect(refreshEvents).toHaveLength(0);
    window.removeEventListener(LIBRARY_ASSETS_REFRESH_EVENT, recordRefresh);
  });

  it('does not send a second delete while the first request is pending', async () => {
    let resolveDelete: (value: unknown) => void = () => undefined;
    mockIngredientsServiceDelete.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDelete = resolve;
        }),
    );
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    await act(async () => {
      await result.current.handleDeleteIngredient(createIngredient());
    });

    const confirm = mockOpenConfirm.mock.calls[0][0] as ConfirmOptions;
    let firstDelete: Promise<unknown> = Promise.resolve();

    act(() => {
      firstDelete = Promise.resolve(confirm.onConfirm());
    });

    await act(async () => {
      await confirm.onConfirm();
    });

    expect(mockIngredientsServiceDelete).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveDelete(undefined);
      await firstDelete;
    });

    expect(mockNotificationsService.success).toHaveBeenCalledTimes(1);
    const remaining = createIngredient({ id: 'older' });
    expect(
      mockSetIngredients.mock.calls[0][0]([createIngredient(), remaining]),
    ).toEqual([remaining]);
  });

  it('allows another single delete after the previous attempt finishes', async () => {
    mockIngredientsServiceDelete.mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    await act(async () => {
      await result.current.handleDeleteIngredient(createIngredient());
    });

    const confirm = mockOpenConfirm.mock.calls[0][0] as ConfirmOptions;

    await act(async () => {
      await confirm.onConfirm();
    });

    mockIngredientsServiceDelete.mockResolvedValueOnce(undefined);

    await act(async () => {
      await confirm.onConfirm();
    });

    expect(mockIngredientsServiceDelete).toHaveBeenCalledTimes(2);
    expect(mockNotificationsService.success).toHaveBeenCalledTimes(1);
  });

  it('updates the parent relationship optimistically', async () => {
    renderHook(() => useIngredientsActions(baseProps));

    const options = ingredientActionsState.lastOptions;
    expect(options).not.toBeNull();

    await act(async () => {
      await options?.onUpdateParent(createIngredient(), 'parent-1');
    });

    expect(mockBulkPatch).toHaveBeenCalledWith('ing-1', {
      parent: 'parent-1',
    });

    const optimisticUpdater = mockSetIngredients.mock.calls[0][0] as (
      prev: IIngredient[],
    ) => IIngredient[];
    const updated = optimisticUpdater([
      createIngredient(),
      createIngredient({ id: 'ing-2' }),
    ]);
    expect(updated[0].parent).toBe('parent-1');
    expect(updated[1].parent).toBeUndefined();
    expect(mockFindAll).not.toHaveBeenCalled();
  });

  it('rolls back the parent update on failure', async () => {
    mockBulkPatch.mockRejectedValue(new Error('boom'));
    renderHook(() => useIngredientsActions(baseProps));

    const ingredient = createIngredient({ parent: 'old-parent' } as never);

    await act(async () => {
      await ingredientActionsState.lastOptions?.onUpdateParent(
        ingredient,
        'parent-1',
      );
    });

    expect(mockNotificationsService.error).toHaveBeenCalledWith(
      'Failed to update ingredient parent',
    );
    const rollbackUpdater = mockSetIngredients.mock.calls.at(-1)?.[0] as (
      prev: IIngredient[],
    ) => IIngredient[];
    const rolledBack = rollbackUpdater([createIngredient()]);
    expect(rolledBack[0].parent).toBe('old-parent');
  });

  it('skips parent updates that target the ingredient itself', async () => {
    renderHook(() => useIngredientsActions(baseProps));

    await act(async () => {
      await ingredientActionsState.lastOptions?.onUpdateParent(
        createIngredient(),
        'ing-1',
      );
    });

    expect(mockBulkPatch).not.toHaveBeenCalled();
  });

  it('opens the upscale confirm dialog when confirm data appears', async () => {
    ingredientActionsState.upscaleConfirmData = {
      cost: 1200,
      ingredient: { category: IngredientCategory.VIDEO },
    };
    mockExecuteUpscale.mockResolvedValue(undefined);

    renderHook(() => useIngredientsActions(baseProps));

    await waitFor(() => {
      expect(mockOpenConfirm).toHaveBeenCalled();
    });

    const confirm = mockOpenConfirm.mock.calls[0][0] as ConfirmOptions;
    expect(confirm.label).toBe('Confirm Upscale');
    expect(confirm.message).toContain('Choose the model');

    confirm.onClose?.();
    expect(mockClearUpscaleConfirm).toHaveBeenCalled();

    await act(async () => {
      await confirm.onConfirm();
    });
    expect(mockExecuteUpscale).toHaveBeenCalled();
  });

  it('names the characters that use bulk-deleted assets as references', async () => {
    mockGetCharacterReferenceWarning.mockResolvedValue(
      'Reference for @vincent',
    );
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    act(() => {
      result.current.setSelectedIngredientIds(['ing-1', 'ing-2']);
    });

    await act(async () => {
      await result.current.handleBulkDelete();
    });

    expect(mockGetCharacterReferenceWarning).toHaveBeenCalledWith([
      'ing-1',
      'ing-2',
    ]);
    const confirm = mockOpenConfirm.mock.calls[0][0] as ConfirmOptions;
    expect(confirm.children).toBe('Reference for @vincent');
    expect(confirm.label).toBe('Move 2 assets to Trash');
  });

  it('restores the selection, keeping the items that could not be restored', async () => {
    mockBulkRestore.mockResolvedValue({
      failed: ['ing-2'],
      restored: ['ing-1'],
    });
    const refreshEvents: Event[] = [];
    const recordRefresh = (event: Event) => {
      refreshEvents.push(event);
    };
    window.addEventListener(LIBRARY_ASSETS_REFRESH_EVENT, recordRefresh);
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    act(() => {
      result.current.setSelectedIngredientIds(['ing-1', 'ing-2']);
    });
    await act(async () => {
      await result.current.handleBulkRestore();
    });

    expect(mockBulkRestore).toHaveBeenCalledWith(['ing-1', 'ing-2']);
    expect(result.current.selectedIngredientIds).toEqual(['ing-2']);
    const dropRestored = mockSetIngredients.mock.calls.at(-1)?.[0] as (
      rows: Array<{ id: string }>,
    ) => Array<{ id: string }>;
    expect(dropRestored([{ id: 'ing-1' }, { id: 'ing-2' }])).toEqual([
      { id: 'ing-2' },
    ]);
    expect(refreshEvents).toHaveLength(1);
    expect(mockNotificationsService.success).toHaveBeenCalledWith(
      'Restored 1 item(s) from Trash',
    );
    expect(mockNotificationsService.error).toHaveBeenCalledWith(
      'Failed to restore 1 item(s). You may not have permission to restore them.',
    );
    window.removeEventListener(LIBRARY_ASSETS_REFRESH_EVENT, recordRefresh);
  });

  it('keeps the selection when the bulk restore request fails', async () => {
    mockBulkRestore.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    act(() => {
      result.current.setSelectedIngredientIds(['ing-1']);
    });
    await act(async () => {
      await result.current.handleBulkRestore();
    });

    expect(result.current.selectedIngredientIds).toEqual(['ing-1']);
    expect(mockNotificationsService.error).toHaveBeenCalledWith(
      'Failed to restore selected items',
    );
  });

  it('bulk deletes the selected ingredients after confirmation', async () => {
    const refreshEvents: Event[] = [];
    const recordRefresh = (event: Event) => {
      refreshEvents.push(event);
    };
    window.addEventListener(LIBRARY_ASSETS_REFRESH_EVENT, recordRefresh);
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    act(() => {
      result.current.setSelectedIngredientIds(['ing-1', 'ing-2']);
    });

    await act(async () => {
      await result.current.handleBulkDelete();
    });

    const confirm = mockOpenConfirm.mock.calls[0][0] as ConfirmOptions;
    expect(confirm.label).toBe('Move 2 assets to Trash');
    expect(confirm.message).toBe(
      'Move 2 selected assets to Trash? You can restore them later.',
    );

    mockBulkDelete.mockResolvedValue({
      deleted: ['ing-1', 'ing-2'],
      failed: [],
      message: 'Deleted 2',
    });

    await act(async () => {
      await confirm.onConfirm();
    });

    expect(mockBulkDelete).toHaveBeenCalledWith({
      ids: ['ing-1', 'ing-2'],
      type: 'ingredients-delete',
    });
    expect(mockNotificationsService.success).toHaveBeenCalledWith('Deleted 2');
    expect(result.current.selectedIngredientIds).toEqual([]);
    expectSidebarRefreshWithoutListFetch(refreshEvents);
    window.removeEventListener(LIBRARY_ASSETS_REFRESH_EVENT, recordRefresh);
  });

  it('reports partial bulk-delete failures', async () => {
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    act(() => {
      result.current.setSelectedIngredientIds(['ing-1']);
    });
    await act(async () => {
      await result.current.handleBulkDelete();
    });

    mockBulkDelete.mockResolvedValue({
      deleted: [],
      failed: ['ing-1'],
    });

    const confirm = mockOpenConfirm.mock.calls[0][0] as ConfirmOptions;
    await act(async () => {
      await confirm.onConfirm();
    });

    expect(mockNotificationsService.error).toHaveBeenCalledWith(
      'Failed to delete 1 ingredient(s). You may not have permission to delete them.',
    );
  });

  it('notifies when bulk delete throws', async () => {
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    act(() => {
      result.current.setSelectedIngredientIds(['ing-1']);
    });
    await act(async () => {
      await result.current.handleBulkDelete();
    });

    mockBulkDelete.mockRejectedValue(new Error('boom'));

    const confirm = mockOpenConfirm.mock.calls[0][0] as ConfirmOptions;
    await act(async () => {
      await confirm.onConfirm();
    });

    expect(mockNotificationsService.error).toHaveBeenCalledWith(
      'Failed to delete selected ingredients',
    );
  });

  it('does not open the bulk-delete confirm with no selection', async () => {
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    await act(async () => {
      await result.current.handleBulkDelete();
    });

    expect(mockOpenConfirm).not.toHaveBeenCalled();
  });

  it('selects a folder and syncs the url', () => {
    const { result } = renderHook(() => useIngredientsActions(baseProps));
    const folder = { id: 'folder-1' } as unknown as IFolder;

    act(() => {
      result.current.handleSelectFolder(folder);
    });

    expect(mockSetQuery).toHaveBeenCalledWith({ folder: 'folder-1' });
    expect(mockRouterReplace).toHaveBeenCalledWith(
      '/manager/ingredients?folder=folder-1',
      { scroll: false },
    );

    const folderUpdater = mockSetSelectedFolderId.mock.calls[0][0] as (
      prev: string | undefined,
    ) => string | undefined;
    expect(folderUpdater(undefined)).toBe('folder-1');
    expect(folderUpdater('folder-1')).toBe('folder-1');
  });

  it('clears the folder selection', () => {
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    act(() => {
      result.current.handleSelectFolder(null);
    });

    expect(mockSetQuery).toHaveBeenCalledWith({ folder: undefined });
    expect(mockRouterReplace).not.toHaveBeenCalled();
  });

  it('moves an ingredient into a folder optimistically', async () => {
    const { result } = renderHook(() => useIngredientsActions(baseProps));
    const folder = { id: 'folder-1' } as unknown as IFolder;

    await act(async () => {
      await result.current.handleFolderDrop(createIngredient(), folder);
    });

    expect(mockBulkPatch).toHaveBeenCalledWith('ing-1', {
      folderId: 'folder-1',
    });
    const optimisticUpdater = mockSetIngredients.mock.calls[0][0] as (
      prev: IIngredient[],
    ) => IIngredient[];
    expect(optimisticUpdater([createIngredient()])[0].folder).toBe('folder-1');
    expect(mockFindAll).not.toHaveBeenCalled();
  });

  it('rolls back a failed folder move', async () => {
    mockBulkPatch.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useIngredientsActions(baseProps));
    const ingredient = createIngredient({ folder: 'old-folder' } as never);

    await act(async () => {
      await result.current.handleFolderDrop(ingredient, {
        id: 'folder-1',
      } as unknown as IFolder);
    });

    expect(mockNotificationsService.error).toHaveBeenCalledWith(
      'Failed to move ingredient to folder',
    );
    const rollbackUpdater = mockSetIngredients.mock.calls.at(-1)?.[0] as (
      prev: IIngredient[],
    ) => IIngredient[];
    expect(rollbackUpdater([createIngredient()])[0].folder).toBe('old-folder');
  });

  it('opens the folder modal for creation and confirms', () => {
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    act(() => {
      result.current.handleCreateFolder();
    });
    expect(mockOpenModal).toHaveBeenCalledWith(ModalEnum.FOLDER);

    act(() => {
      result.current.handleFolderModalConfirm(true);
    });
    expect(mockFindAllFolders).toHaveBeenCalled();
    expect(mockFindAll).toHaveBeenCalledWith(true);
  });

  it('routes openIngredientModal by modal id', async () => {
    const { result } = renderHook(() => useIngredientsActions(baseProps));
    const ingredient = createIngredient();

    act(() => {
      result.current.openIngredientModal(ModalEnum.POST_BATCH, ingredient);
    });
    expect(mockOpenPostBatchModal).toHaveBeenCalledWith(ingredient);

    await act(async () => {
      await result.current.openIngredientModal(ModalEnum.CONFIRM, ingredient);
    });
    expect(mockOpenConfirm).toHaveBeenCalled();

    act(() => {
      result.current.openIngredientModal(ModalEnum.UPLOAD);
    });
    expect(mockOpenUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        category: IngredientCategory.VIDEO,
        parentId: 'brand-1',
        parentModel: 'Brand',
      }),
    );

    act(() => {
      result.current.openIngredientModal(ModalEnum.FOLDER);
    });
    expect(mockOpenModal).toHaveBeenCalledWith(ModalEnum.FOLDER);
  });

  it('omits the brand parent for superadmin uploads', () => {
    const { result } = renderHook(() =>
      useIngredientsActions({ ...baseProps, scope: PageScope.SUPERADMIN }),
    );

    act(() => {
      result.current.openIngredientModal(ModalEnum.UPLOAD);
    });

    expect(mockOpenUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        parentId: undefined,
        parentModel: undefined,
      }),
    );
  });

  it('requires at least two ingredients to merge', async () => {
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    await act(async () => {
      await result.current.handleMerge();
    });

    expect(mockPostMerge).not.toHaveBeenCalled();
  });

  it('merges videos and resolves via websocket completion', async () => {
    const unsubscribe = vi.fn();
    mockSubscribe.mockReturnValue(unsubscribe);
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    act(() => {
      result.current.setSelectedIngredientIds(['ing-1', 'ing-2']);
    });

    await act(async () => {
      await result.current.handleMerge();
    });

    expect(mockPostMerge).toHaveBeenCalledWith({
      category: IngredientCategory.VIDEO,
      ids: ['ing-1', 'ing-2'],
    });
    expect(mockSubscribe).toHaveBeenCalledWith(
      '/ws/videos/video-1',
      expect.any(Function),
    );
    expect(socketSubscriptionsRef.current).toContain(unsubscribe);
    expect(result.current.selectedIngredientIds).toEqual([]);

    const handler = mockSubscribe.mock.calls[0][1] as (data: {
      status: WebSocketEventStatus;
    }) => void;

    act(() => {
      handler({ status: WebSocketEventStatus.COMPLETED });
    });

    expect(mockNotificationsService.success).toHaveBeenCalledWith(
      'Videos merged successfully!',
    );
    expect(result.current.isMerging).toBe(false);
    expect(unsubscribe).toHaveBeenCalled();
    expect(socketSubscriptionsRef.current).not.toContain(unsubscribe);
  });

  it('reports websocket merge failures', async () => {
    const unsubscribe = vi.fn();
    mockSubscribe.mockReturnValue(unsubscribe);
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    act(() => {
      result.current.setSelectedIngredientIds(['ing-1', 'ing-2']);
    });

    await act(async () => {
      await result.current.handleMerge();
    });

    const handler = mockSubscribe.mock.calls[0][1] as (data: {
      status: WebSocketEventStatus;
    }) => void;

    act(() => {
      handler({ status: WebSocketEventStatus.FAILED });
    });

    expect(mockNotificationsService.error).toHaveBeenCalledWith(
      'Video merge failed',
    );
    expect(unsubscribe).toHaveBeenCalled();
  });

  it('notifies when the merge request fails', async () => {
    mockPostMerge.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    act(() => {
      result.current.setSelectedIngredientIds(['ing-1', 'ing-2']);
    });

    await act(async () => {
      await result.current.handleMerge();
    });

    expect(mockNotificationsService.error).toHaveBeenCalledWith(
      'Failed to merge videos',
    );
    expect(result.current.isMerging).toBe(false);
  });

  it('clears the current selection', () => {
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    act(() => {
      result.current.setSelectedIngredientIds(['ing-1']);
    });
    act(() => {
      result.current.handleClearSelection();
    });

    expect(result.current.selectedIngredientIds).toEqual([]);
  });

  it('opens and closes the lightbox around a media ingredient', () => {
    const { result } = renderHook(() => useIngredientsActions(baseProps));
    const media = [createIngredient(), createIngredient({ id: 'ing-2' })];

    let didOpen = false;
    act(() => {
      didOpen = result.current.openLightboxForIngredient(media[1], media);
    });

    expect(didOpen).toBe(true);
    expect(result.current.lightboxOpen).toBe(true);
    expect(result.current.lightboxIndex).toBe(1);

    act(() => {
      result.current.closeLightbox();
    });
    expect(result.current.lightboxOpen).toBe(false);

    let didOpenMissing = true;
    act(() => {
      didOpenMissing = result.current.openLightboxForIngredient(
        createIngredient({ id: 'missing' }),
        media,
      );
    });
    expect(didOpenMissing).toBe(false);
  });

  it('applies a scope change to a specific ingredient', async () => {
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    await act(async () => {
      await result.current.handleScopeChange(
        AssetScope.ORGANIZATION,
        createIngredient(),
      );
    });

    const updater = mockSetIngredients.mock.calls[0][0] as (
      prev: IIngredient[],
    ) => IIngredient[];
    const updated = updater([createIngredient()]);
    expect(updated[0].scope).toBe(AssetScope.ORGANIZATION);
  });

  it('refetches on scope change without an updated ingredient', async () => {
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    await act(async () => {
      await result.current.handleScopeChange(AssetScope.ORGANIZATION);
    });

    expect(mockFindAll).toHaveBeenCalledWith(true);
  });

  it('keeps older rows on screen when archiving one asset', () => {
    renderHook(() => useIngredientsActions(baseProps));
    const other = createIngredient({ id: 'other' });
    act(() =>
      ingredientActionsState.lastOptions?.onArchived(createIngredient()),
    );
    expect(
      mockSetIngredients.mock.calls[0][0]([createIngredient(), other]),
    ).toEqual([other]);
  });

  it('delegates simple handlers to useIngredientActions', async () => {
    const { result } = renderHook(() => useIngredientsActions(baseProps));
    const ingredient = createIngredient();

    await act(async () => {
      await result.current.handleArchiveIngredient(ingredient);
      await result.current.handleConvertToPortrait(ingredient);
      await result.current.handleGenerateCaptions(ingredient);
      await result.current.handleUpdateParent(ingredient, 'parent-1');
      await result.current.handleRefresh(true);
    });

    expect(ingredientActionsHandlers.handleMarkArchived).toHaveBeenCalledWith(
      ingredient,
    );
    expect(ingredientActionsHandlers.handlePortrait).toHaveBeenCalledWith(
      ingredient,
    );
    expect(
      ingredientActionsHandlers.handleGenerateCaptions,
    ).toHaveBeenCalledWith(ingredient);
    expect(ingredientActionsHandlers.handleUpdateParent).toHaveBeenCalledWith(
      ingredient,
      'parent-1',
    );
    expect(mockFindAll).toHaveBeenCalledWith(true);
  });

  it('asks the sidebar to reload its counts after a list refresh', async () => {
    const refreshEvents: Event[] = [];
    const recordRefresh = (event: Event) => {
      refreshEvents.push(event);
    };
    window.addEventListener(LIBRARY_ASSETS_REFRESH_EVENT, recordRefresh);
    const { result } = renderHook(() => useIngredientsActions(baseProps));

    await act(async () => {
      await result.current.handleRefresh(true);
    });

    expect(mockFindAll).toHaveBeenCalledWith(true);
    expectSidebarRefreshWithoutListFetch(refreshEvents);
    window.removeEventListener(LIBRARY_ASSETS_REFRESH_EVENT, recordRefresh);
  });

  it('reposts a rebuilt image generation payload on reprompt', async () => {
    renderHook(() => useIngredientsActions(baseProps));

    const ingredient = createIngredient({
      category: IngredientCategory.IMAGE,
      format: IngredientFormat.SQUARE,
      height: 1024,
      id: 'ing-image-1',
      modelUsed: 'flux-schnell',
      text: 'a neon cityscape at night',
      width: 1024,
    });

    await act(async () => {
      await ingredientActionsState.lastOptions?.onReprompt(ingredient);
    });

    expect(mockImagesPost).toHaveBeenCalledWith({
      category: IngredientCategory.IMAGE,
      format: IngredientFormat.SQUARE,
      height: 1024,
      model: 'flux-schnell',
      text: 'a neon cityscape at night',
      width: 1024,
    });
    expect(mockVideosPost).not.toHaveBeenCalled();
    expect(mockNotificationsService.success).toHaveBeenCalledWith(
      'Reprompt started',
    );
    expect(mockFindAll).toHaveBeenCalledWith(true);
  });

  it('falls back to metadata dimensions and promptText for a video reprompt', async () => {
    renderHook(() => useIngredientsActions(baseProps));

    const ingredient = createIngredient({
      category: IngredientCategory.VIDEO,
      id: 'ing-video-1',
      metadataHeight: 720,
      metadataWidth: 1280,
      modelUsed: 'p-video',
      promptText: 'a drone shot of the coastline',
    });

    await act(async () => {
      await ingredientActionsState.lastOptions?.onReprompt(ingredient);
    });

    expect(mockVideosPost).toHaveBeenCalledWith({
      category: IngredientCategory.VIDEO,
      format: undefined,
      height: 720,
      model: 'p-video',
      text: 'a drone shot of the coastline',
      width: 1280,
    });
    expect(mockImagesPost).not.toHaveBeenCalled();
    expect(mockNotificationsService.success).toHaveBeenCalledWith(
      'Reprompt started',
    );
    expect(mockFindAll).toHaveBeenCalledWith(true);
  });

  it('notifies without posting when the ingredient has no usable prompt', async () => {
    renderHook(() => useIngredientsActions(baseProps));

    const ingredient = createIngredient({
      category: IngredientCategory.IMAGE,
      id: 'ing-image-2',
      promptText: '   ',
      text: undefined,
    });

    await act(async () => {
      await ingredientActionsState.lastOptions?.onReprompt(ingredient);
    });

    expect(mockImagesPost).not.toHaveBeenCalled();
    expect(mockVideosPost).not.toHaveBeenCalled();
    expect(mockNotificationsService.warning).toHaveBeenCalledWith(
      'No prompt available to reprompt this ingredient',
    );
    expect(mockFindAll).not.toHaveBeenCalledWith(true);
  });

  it('notifies when the reprompt generation request fails', async () => {
    mockImagesPost.mockRejectedValue(new Error('boom'));
    renderHook(() => useIngredientsActions(baseProps));

    const ingredient = createIngredient({
      category: IngredientCategory.IMAGE,
      id: 'ing-image-3',
      text: 'a neon cityscape at night',
    });

    await act(async () => {
      await ingredientActionsState.lastOptions?.onReprompt(ingredient);
    });

    expect(mockNotificationsService.error).toHaveBeenCalledWith(
      'Failed to reprompt ingredient',
    );
  });
});
