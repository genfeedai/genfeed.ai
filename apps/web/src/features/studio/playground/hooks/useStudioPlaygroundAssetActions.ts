'use client';

import {
  useConfirmModal,
  usePostModal,
} from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { type IngredientFormat, IngredientStatus } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  VIDEO_FORMAT_DIMENSIONS,
} from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type { StudioPlaygroundJob } from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import { isAvatarVideoIngredient } from '@genfeedai/helpers/media/ingredient-type.helper';
import type { MasonryTransformActions } from '@genfeedai/props/content/masonry.props';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useCharacterReferenceDeleteWarning } from '@hooks/data/personas/use-character-reference-delete-warning/use-character-reference-delete-warning';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useStoryboardEntry } from '@hooks/ui/use-storyboard-entry/use-storyboard-entry';
import { IngredientsService } from '@services/content/ingredients.service';
import { ClipboardService } from '@services/core/clipboard.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { VideosService } from '@services/ingredients/videos.service';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef } from 'react';
import type {
  StudioFailedIngredientRecoveryActions,
  StudioPlaygroundAssetActions,
} from '@/features/studio/props/studio-playground.props';
import type { UseStudioPlaygroundGalleryReturn } from './useStudioPlaygroundGallery';

export interface UseStudioPlaygroundAssetActionsParams {
  transformActions?: MasonryTransformActions;
  failedRecovery?: StudioFailedIngredientRecoveryActions;
  onAttachReference: (ingredient: IIngredient, type: 'image' | 'video') => void;
  onDeleted?: (id: string) => void;
  onRefresh: () => void;
  updateAsset: UseStudioPlaygroundGalleryReturn['updateAsset'];
  onInspectIngredient: (ingredient: IIngredient) => void;
}

/**
 * Studio adapter for the shared masonry action contract. The leaf components
 * share the optional workspace transform owner; this hook supplies the surrounding
 * product actions that need Studio state, global overlays, or a confirmation.
 */
export function useStudioPlaygroundAssetActions({
  transformActions,
  failedRecovery,
  onAttachReference,
  onDeleted,
  onRefresh,
  updateAsset,
  onInspectIngredient,
}: UseStudioPlaygroundAssetActionsParams): StudioPlaygroundAssetActions {
  const translate = useTranslations('pages.studioPlayground');
  const { createFromAsset } = useStoryboardEntry();
  const router = useRouter();
  const { href } = useOrgUrl();
  const clipboardService = useMemo(() => ClipboardService.getInstance(), []);
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );
  const { openConfirm } = useConfirmModal();
  const { openPostBatchModal } = usePostModal({ onRefresh });
  const getCharacterReferenceWarning = useCharacterReferenceDeleteWarning();
  const getIngredientsService = useAuthedService((token: string) =>
    IngredientsService.getInstance(token),
  );
  const getVideosService = useAuthedService((token: string) =>
    VideosService.getInstance(token),
  );

  const patchIngredient = useCallback(
    async (
      ingredient: IIngredient,
      patch: Partial<Pick<IIngredient, 'isFavorite' | 'status'>>,
      actionLabel: string,
    ) => {
      try {
        const service = await getIngredientsService();
        await service.patch(ingredient.id, patch);
        await updateAsset(ingredient.id, patch);
      } catch (error) {
        logger.error(`Failed to ${actionLabel} Studio asset`, error);
        notificationsService.error(`Failed to ${actionLabel} asset`);
      }
    },
    [getIngredientsService, notificationsService, updateAsset],
  );

  const onCopyPrompt = useCallback(
    async (ingredient: IIngredient) => {
      if (!ingredient.promptText) {
        notificationsService.info('No prompt to copy');
        return;
      }

      try {
        await clipboardService.copyToClipboard(ingredient.promptText);
        notificationsService.success('Prompt copied to clipboard');
      } catch (error) {
        logger.error('Failed to copy Studio asset prompt', error);
        notificationsService.error('Failed to copy prompt');
      }
    },
    [clipboardService, notificationsService],
  );

  const onToggleFavorite = useCallback(
    (ingredient: IIngredient) =>
      patchIngredient(
        ingredient,
        { isFavorite: !ingredient.isFavorite },
        'update favorite status for',
      ),
    [patchIngredient],
  );

  const changeStatus = useCallback(
    (
      ingredient: IIngredient,
      status: IngredientStatus,
      actionLabel: string,
    ) => {
      if (ingredient.status === status) {
        return Promise.resolve();
      }
      return patchIngredient(ingredient, { status }, actionLabel);
    },
    [patchIngredient],
  );

  const deletePersistedIngredient = useCallback(
    async (ingredientId: string, localJobId: string = ingredientId) => {
      try {
        const service = await getIngredientsService();
        const result = await service.bulkDelete({
          ids: [ingredientId],
          type: 'ingredients-delete',
        });

        if (!result.deleted.includes(ingredientId)) {
          throw new Error(
            result.message || `Ingredient ${ingredientId} was not deleted`,
          );
        }

        notificationsService.success(translate('movedToTrash'));
        onDeleted?.(localJobId);
        await updateAsset(ingredientId, null);
      } catch (error) {
        logger.error('Failed to remove Studio generation', error);
        notificationsService.error(translate('removeFailed'));
      }
    },
    [
      getIngredientsService,
      notificationsService,
      onDeleted,
      updateAsset,
      translate,
    ],
  );

  const onDeleteIngredient = useCallback(
    async (ingredient: IIngredient) => {
      const children = await getCharacterReferenceWarning([ingredient.id]);
      if (children === null) {
        return;
      }

      openConfirm({
        children,
        confirmLabel: 'Move to Trash',
        isError: true,
        label: 'Move to Trash',
        message: 'Move this asset to Trash? You can restore it later.',
        onConfirm: () =>
          deletePersistedIngredient(ingredient.id, ingredient.id),
      });
    },
    [deletePersistedIngredient, getCharacterReferenceWarning, openConfirm],
  );

  const onRemoveGeneration = useCallback(
    async (job: StudioPlaygroundJob) => {
      const children = job.ingredientId
        ? await getCharacterReferenceWarning([job.ingredientId])
        : undefined;
      if (children === null) {
        return;
      }

      openConfirm({
        children,
        confirmLabel: translate('remove'),
        isError: true,
        label: translate('removeDialogTitle'),
        message: job.ingredientId
          ? translate('removePersistedMessage')
          : translate('removeLocalMessage'),
        onConfirm: async () => {
          if (job.ingredientId) {
            await deletePersistedIngredient(job.ingredientId, job.id);
            return;
          }

          onDeleted?.(job.id);
          notificationsService.success(translate('generationRemoved'));
        },
      });
    },
    [
      deletePersistedIngredient,
      getCharacterReferenceWarning,
      notificationsService,
      onDeleted,
      openConfirm,
      translate,
    ],
  );

  // Hands the video to the Studio editor (an avatar video to its finish step)
  // through the route constant,
  // so a rename of the editor route carries through here.
  const onOpenInEditor = useCallback(
    (ingredient: IIngredient) => {
      const source = isAvatarVideoIngredient(ingredient) ? 'avatar' : 'video';
      router.push(
        href(`${APP_ROUTES.STUDIO.EDITOR}?${source}=${ingredient.id}`),
      );
    },
    [href, router],
  );

  // The resize endpoint answers with the new PROCESSING child at once; the
  // refresh puts it in the gallery, where the socket queue settles it. A
  // second click while that request is open would start a second resize.
  const pendingResizesRef = useRef(new Set<string>());
  const onResize = useCallback(
    async (ingredient: IIngredient, format: IngredientFormat) => {
      const resizeKey = `${ingredient.id}:${format}`;
      if (pendingResizesRef.current.has(resizeKey)) {
        return;
      }
      pendingResizesRef.current.add(resizeKey);
      try {
        const service = await getVideosService();
        await service.postResize(
          ingredient.id,
          VIDEO_FORMAT_DIMENSIONS[format],
        );
        notificationsService.success(
          translate('resizeStarted', {
            format: translate(`resizeFormats.${format}`),
          }),
        );
        onRefresh();
      } catch (error) {
        logger.error('Failed to resize Studio video', error);
        notificationsService.error(translate('resizeFailed'));
      } finally {
        pendingResizesRef.current.delete(resizeKey);
      }
    },
    [getVideosService, notificationsService, onRefresh, translate],
  );

  const onSeeDetails = onInspectIngredient;

  return useMemo(
    () => ({
      failedRecovery,
      transformActions,
      onReviewUpdated: (asset: IIngredient) =>
        void updateAsset(asset.id, { status: asset.status }),
      onClickIngredient: onSeeDetails,
      onConvertToVideo: (ingredient: IIngredient) =>
        onAttachReference(ingredient, 'video'),
      onCopyPrompt,
      onCreateVariation: (ingredient: IIngredient) =>
        onAttachReference(ingredient, 'image'),
      onDeleteIngredient,
      onMarkArchived: (ingredient: IIngredient) =>
        changeStatus(ingredient, IngredientStatus.ARCHIVED, 'archive'),
      onMarkRejected: (ingredient: IIngredient) =>
        changeStatus(ingredient, IngredientStatus.REJECTED, 'reject'),
      onMarkValidated: (ingredient: IIngredient) =>
        changeStatus(ingredient, IngredientStatus.VALIDATED, 'validate'),
      onOpenInEditor,
      onPublishIngredient: openPostBatchModal,
      onRefresh,
      onRemoveGeneration,
      onResize,
      onSeeDetails,
      onToggleFavorite,
      onUseAsVideoReference: createFromAsset,
    }),
    [
      transformActions,
      updateAsset,
      changeStatus,
      createFromAsset,
      failedRecovery,
      onAttachReference,
      onCopyPrompt,
      onDeleteIngredient,
      onOpenInEditor,
      onRefresh,
      onRemoveGeneration,
      onResize,
      onSeeDetails,
      onToggleFavorite,
      openPostBatchModal,
    ],
  );
}
