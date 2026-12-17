import {
  IngredientCategory,
  IngredientFormat,
  IngredientStatus,
} from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const updateAsset = vi.fn();
const mocks = vi.hoisted(() => ({
  createFromAsset: vi.fn(),
  bulkDelete: vi.fn(),
  copyToClipboard: vi.fn(),
  notificationsError: vi.fn(),
  notificationsInfo: vi.fn(),
  notificationsSuccess: vi.fn(),
  getCharacterReferenceWarning: vi.fn(),
  openConfirm: vi.fn(),
  openPostBatchModal: vi.fn(),
  patch: vi.fn(),
  postResize: vi.fn(),
  push: vi.fn(),
}));

vi.mock('@hooks/ui/use-storyboard-entry/use-storyboard-entry', () => ({
  useStoryboardEntry: () => ({ createFromAsset: mocks.createFromAsset }),
}));

vi.mock(
  '@hooks/data/personas/use-character-reference-delete-warning/use-character-reference-delete-warning',
  () => ({
    useCharacterReferenceDeleteWarning: () =>
      mocks.getCharacterReferenceWarning,
  }),
);

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    bulkDelete: mocks.bulkDelete,
    patch: mocks.patch,
    postResize: mocks.postResize,
  }),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useConfirmModal: () => ({ openConfirm: mocks.openConfirm }),
    usePostModal: () => ({ openPostBatchModal: mocks.openPostBatchModal }),
  }),
);

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/default/default${path}` }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock('@services/content/ingredients.service', () => ({
  IngredientsService: { getInstance: vi.fn() },
}));

vi.mock('@services/ingredients/videos.service', () => ({
  VideosService: { getInstance: vi.fn() },
}));

vi.mock('@services/core/clipboard.service', () => ({
  ClipboardService: {
    getInstance: () => ({ copyToClipboard: mocks.copyToClipboard }),
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: mocks.notificationsError,
      info: mocks.notificationsInfo,
      success: mocks.notificationsSuccess,
    }),
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

import { useStudioPlaygroundAssetActions } from './useStudioPlaygroundAssetActions';

const ingredient = {
  category: IngredientCategory.IMAGE,
  id: 'ingredient-1',
  isFavorite: false,
  promptText: 'A clean product photograph',
  status: IngredientStatus.GENERATED,
} as IIngredient;

describe('useStudioPlaygroundAssetActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCharacterReferenceWarning.mockResolvedValue(undefined);
    mocks.bulkDelete.mockResolvedValue({
      deleted: [ingredient.id],
      failed: [],
      message: 'Successfully deleted 1 ingredient(s)',
    });
    mocks.copyToClipboard.mockResolvedValue(undefined);
    mocks.patch.mockResolvedValue(undefined);
  });

  it('forwards the workspace transform owner without replacing its callbacks', () => {
    const transformActions = {
      getAvailability: () => ({ isAvailable: true }),
      isUpscaling: false,
      isExtending: false,
      onUpscale: vi.fn(),
      onExtend: vi.fn(),
    };
    const { result } = renderHook(() =>
      useStudioPlaygroundAssetActions({
        updateAsset,
        onAttachReference: vi.fn(),
        onInspectIngredient: vi.fn(),
        onRefresh: vi.fn(),
        transformActions,
      }),
    );
    expect(result.current.transformActions).toBe(transformActions);
  });

  it('reconnects gallery assets to details, publishing, and the composer', () => {
    const onAttachReference = vi.fn();
    const onInspectIngredient = vi.fn();
    const onRefresh = vi.fn();
    const { result } = renderHook(() =>
      useStudioPlaygroundAssetActions({
        updateAsset,
        onAttachReference,
        onRefresh,
        onInspectIngredient,
      }),
    );

    act(() => result.current.onClickIngredient(ingredient));
    act(() => result.current.onPublishIngredient(ingredient));
    act(() => result.current.onCreateVariation(ingredient));
    act(() => result.current.onConvertToVideo(ingredient));
    act(() => result.current.onUseAsVideoReference(ingredient));

    act(() => result.current.onSeeDetails(ingredient));
    expect(onInspectIngredient).toHaveBeenCalledTimes(2);
    expect(onInspectIngredient).toHaveBeenCalledWith(ingredient);
    expect(mocks.openPostBatchModal).toHaveBeenCalledWith(ingredient);
    expect(onAttachReference).toHaveBeenNthCalledWith(1, ingredient, 'image');
    expect(onAttachReference).toHaveBeenNthCalledWith(2, ingredient, 'video');
    expect(mocks.createFromAsset).toHaveBeenCalledWith(ingredient);
  });

  it('opens a video in the Studio editor through the editor route', () => {
    const { result } = renderHook(() =>
      useStudioPlaygroundAssetActions({
        updateAsset,
        onInspectIngredient: vi.fn(),
        onAttachReference: vi.fn(),
        onRefresh: vi.fn(),
      }),
    );

    act(() => result.current.onOpenInEditor({ ...ingredient, id: 'video-1' }));

    expect(mocks.push).toHaveBeenCalledWith(
      '/default/default/editor?video=video-1',
    );

    act(() =>
      result.current.onOpenInEditor({
        ...ingredient,
        category: IngredientCategory.AVATAR,
        id: 'avatar-1',
        metadataExtension: 'mp4',
      }),
    );
    expect(mocks.push).toHaveBeenLastCalledWith(
      '/default/default/editor?avatar=avatar-1',
    );
  });

  it('resizes a video to the target format dimensions and refreshes the gallery', async () => {
    mocks.postResize.mockResolvedValueOnce({ id: 'resized-1' });
    const onRefresh = vi.fn();
    const { result } = renderHook(() =>
      useStudioPlaygroundAssetActions({
        updateAsset,
        onInspectIngredient: vi.fn(),
        onAttachReference: vi.fn(),
        onRefresh,
      }),
    );

    await act(async () => {
      await result.current.onResize(
        { ...ingredient, id: 'video-1' },
        IngredientFormat.SQUARE,
      );
    });

    expect(mocks.postResize).toHaveBeenCalledWith('video-1', {
      height: 1080,
      width: 1080,
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(mocks.notificationsSuccess).toHaveBeenCalledWith(
      'Resizing to square. The result appears here when it is ready.',
    );
  });

  it('starts one resize when the action is clicked twice before it answers', async () => {
    let answer: (value: unknown) => void = () => undefined;
    mocks.postResize.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const { result } = renderHook(() =>
      useStudioPlaygroundAssetActions({
        updateAsset,
        onInspectIngredient: vi.fn(),
        onAttachReference: vi.fn(),
        onRefresh: vi.fn(),
      }),
    );

    let first: Promise<void> | void;
    await act(async () => {
      first = result.current.onResize(ingredient, IngredientFormat.SQUARE);
      await result.current.onResize(ingredient, IngredientFormat.SQUARE);
    });
    await act(async () => {
      answer({ id: 'resized-1' });
      await first;
    });

    expect(mocks.postResize).toHaveBeenCalledTimes(1);
  });

  it('reports a failed resize without refreshing', async () => {
    mocks.postResize.mockRejectedValueOnce(new Error('queue down'));
    const onRefresh = vi.fn();
    const { result } = renderHook(() =>
      useStudioPlaygroundAssetActions({
        updateAsset,
        onInspectIngredient: vi.fn(),
        onAttachReference: vi.fn(),
        onRefresh,
      }),
    );

    await act(async () => {
      await result.current.onResize(ingredient, IngredientFormat.LANDSCAPE);
    });

    expect(onRefresh).not.toHaveBeenCalled();
    expect(mocks.notificationsError).toHaveBeenCalledWith(
      'Failed to resize video',
    );
  });

  it('copies prompts and persists favorite and review status changes', async () => {
    const onRefresh = vi.fn();
    const { result } = renderHook(() =>
      useStudioPlaygroundAssetActions({
        updateAsset,
        onInspectIngredient: vi.fn(),
        onAttachReference: vi.fn(),
        onRefresh,
      }),
    );

    await act(async () => {
      await result.current.onCopyPrompt(ingredient);
      await result.current.onToggleFavorite(ingredient);
      await result.current.onMarkValidated(ingredient);
    });

    expect(mocks.copyToClipboard).toHaveBeenCalledWith(ingredient.promptText);
    expect(mocks.patch).toHaveBeenNthCalledWith(1, ingredient.id, {
      isFavorite: true,
    });
    expect(mocks.patch).toHaveBeenNthCalledWith(2, ingredient.id, {
      status: IngredientStatus.VALIDATED,
    });
    expect(updateAsset).toHaveBeenCalledWith(ingredient.id, {
      isFavorite: true,
    });
    expect(updateAsset).toHaveBeenCalledWith(ingredient.id, {
      status: IngredientStatus.VALIDATED,
    });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('confirms deletion before removing an ingredient', async () => {
    const onDeleted = vi.fn();
    const onRefresh = vi.fn();
    const { result } = renderHook(() =>
      useStudioPlaygroundAssetActions({
        updateAsset,
        onInspectIngredient: vi.fn(),
        onAttachReference: vi.fn(),
        onDeleted,
        onRefresh,
      }),
    );

    await act(async () => result.current.onDeleteIngredient(ingredient));

    const confirm = mocks.openConfirm.mock.calls.at(-1)?.[0] as {
      confirmLabel: string;
      isError: boolean;
      message: string;
      onConfirm: () => Promise<void>;
    };
    expect(confirm).toMatchObject({
      confirmLabel: 'Move to Trash',
      isError: true,
      label: 'Move to Trash',
      message: 'Move this asset to Trash? You can restore it later.',
    });

    await act(confirm.onConfirm);

    expect(mocks.bulkDelete).toHaveBeenCalledWith({
      ids: [ingredient.id],
      type: 'ingredients-delete',
    });
    expect(onDeleted).toHaveBeenCalledWith(ingredient.id);
    expect(updateAsset).toHaveBeenCalledWith(ingredient.id, null);
    expect(onRefresh).not.toHaveBeenCalled();
    expect(mocks.notificationsSuccess).toHaveBeenCalledWith('Moved to Trash');
  });

  it('names the characters that use the asset as a reference before deleting', async () => {
    mocks.getCharacterReferenceWarning.mockResolvedValue(
      'Reference for @vincent',
    );
    const { result } = renderHook(() =>
      useStudioPlaygroundAssetActions({
        updateAsset,
        onInspectIngredient: vi.fn(),
        onAttachReference: vi.fn(),
        onRefresh: vi.fn(),
      }),
    );

    await act(async () => result.current.onDeleteIngredient(ingredient));

    expect(mocks.getCharacterReferenceWarning).toHaveBeenCalledWith([
      ingredient.id,
    ]);
    expect(mocks.openConfirm.mock.calls.at(-1)?.[0]).toMatchObject({
      children: 'Reference for @vincent',
      message: 'Move this asset to Trash? You can restore it later.',
    });
  });

  it('names the characters that use a persisted generation as a reference', async () => {
    mocks.getCharacterReferenceWarning.mockResolvedValue(
      'Reference for @vincent',
    );
    const { result } = renderHook(() =>
      useStudioPlaygroundAssetActions({
        updateAsset,
        onInspectIngredient: vi.fn(),
        onAttachReference: vi.fn(),
        onRefresh: vi.fn(),
      }),
    );

    await act(async () =>
      result.current.onRemoveGeneration({
        createdAt: 1,
        id: 'live-job-1',
        ingredientId: 'ingredient-1',
        prompt: 'A prompt',
        status: IngredientStatus.GENERATED,
        type: 'image',
      }),
    );

    expect(mocks.getCharacterReferenceWarning).toHaveBeenCalledWith([
      'ingredient-1',
    ]);
    expect(mocks.openConfirm.mock.calls.at(-1)?.[0]).toMatchObject({
      children: 'Reference for @vincent',
    });
  });

  it('removes a client-only failed generation without calling the API', async () => {
    const onDeleted = vi.fn();
    const { result } = renderHook(() =>
      useStudioPlaygroundAssetActions({
        updateAsset,
        onInspectIngredient: vi.fn(),
        onAttachReference: vi.fn(),
        onDeleted,
        onRefresh: vi.fn(),
      }),
    );
    const failedJob = {
      createdAt: 1,
      id: 'failed-local',
      prompt: 'A failed prompt',
      status: IngredientStatus.FAILED,
      type: 'image' as const,
    };

    await act(async () => result.current.onRemoveGeneration(failedJob));
    const confirm = mocks.openConfirm.mock.calls.at(-1)?.[0] as {
      onConfirm: () => Promise<void>;
    };
    await act(confirm.onConfirm);

    expect(mocks.bulkDelete).not.toHaveBeenCalled();
    expect(onDeleted).toHaveBeenCalledWith('failed-local');
  });

  it('soft-deletes a persisted failed generation before removing its card', async () => {
    const onDeleted = vi.fn();
    const onRefresh = vi.fn();
    const { result } = renderHook(() =>
      useStudioPlaygroundAssetActions({
        updateAsset,
        onInspectIngredient: vi.fn(),
        onAttachReference: vi.fn(),
        onDeleted,
        onRefresh,
      }),
    );

    await act(async () =>
      result.current.onRemoveGeneration({
        createdAt: 1,
        id: 'live-job-1',
        ingredientId: 'ingredient-failed-1',
        prompt: 'A failed prompt',
        status: IngredientStatus.FAILED,
        type: 'image',
      }),
    );
    const confirm = mocks.openConfirm.mock.calls.at(-1)?.[0] as {
      onConfirm: () => Promise<void>;
    };
    mocks.bulkDelete.mockResolvedValueOnce({
      deleted: ['ingredient-failed-1'],
      failed: [],
      message: 'Successfully deleted 1 ingredient(s)',
    });
    await act(confirm.onConfirm);

    expect(mocks.bulkDelete).toHaveBeenCalledWith({
      ids: ['ingredient-failed-1'],
      type: 'ingredients-delete',
    });
    expect(onDeleted).toHaveBeenCalledWith('live-job-1');
    expect(updateAsset).toHaveBeenCalledWith('ingredient-failed-1', null);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('keeps a persisted failed card visible when soft-delete fails', async () => {
    const onDeleted = vi.fn();
    const { result } = renderHook(() =>
      useStudioPlaygroundAssetActions({
        updateAsset,
        onInspectIngredient: vi.fn(),
        onAttachReference: vi.fn(),
        onDeleted,
        onRefresh: vi.fn(),
      }),
    );

    await act(async () =>
      result.current.onRemoveGeneration({
        createdAt: 1,
        id: 'live-job-1',
        ingredientId: 'ingredient-failed-1',
        prompt: 'A failed prompt',
        status: IngredientStatus.FAILED,
        type: 'image',
      }),
    );
    const confirm = mocks.openConfirm.mock.calls.at(-1)?.[0] as {
      onConfirm: () => Promise<void>;
    };
    mocks.bulkDelete.mockResolvedValueOnce({
      deleted: [],
      failed: ['ingredient-failed-1'],
      message: 'Not deleted',
    });
    await act(confirm.onConfirm);

    expect(onDeleted).not.toHaveBeenCalled();
    expect(mocks.notificationsError).toHaveBeenCalledWith(
      'Failed to remove generation',
    );
  });
});

it('passes only the supplied shared recovery capability through the action adapter', () => {
  const capability = {
    onRetryFailedIngredient: vi.fn(),
    onReviewFailedIngredient: vi.fn().mockResolvedValue(undefined),
    isRecovering: true,
    retriedIds: ['saved'],
  };
  const { result } = renderHook(() =>
    useStudioPlaygroundAssetActions({
      updateAsset,
      failedRecovery: capability,
      onAttachReference: vi.fn(),
      onInspectIngredient: vi.fn(),
      onRefresh: vi.fn(),
    }),
  );
  expect(result.current.failedRecovery).toBe(capability);
});
