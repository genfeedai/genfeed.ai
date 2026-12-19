import { useOptionalConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.context';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import {
  AssetCategory,
  IngredientCategory,
  IngredientFormat,
  IngredientStatus,
  ModalEnum,
  ModelCategory,
} from '@genfeedai/contracts';
import {
  createLibraryAssetRoute,
  hasNativeExtend,
} from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type { MasonryActionStates } from '@genfeedai/contracts/interfaces/hooks/hooks.interface';
import { getModelCapability } from '@genfeedai/helpers/model-capability.helper';
import { AssetsService } from '@genfeedai/services/content/assets.service';
import { ClipboardService } from '@genfeedai/services/core/clipboard.service';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import type { VideosService } from '@genfeedai/services/ingredients/videos.service';
import {
  isImageIngredient,
  isVideoIngredient,
} from '@genfeedai/utils/media/ingredient-type.util';
import { IngredientEndpoints } from '@genfeedai/utils/media/ingredients.util';
import { openModal } from '@helpers/ui/modal/modal.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useElements } from '@hooks/data/elements/use-elements/use-elements';
import { useIngredientServices } from '@hooks/data/ingredients/use-ingredient-services/use-ingredient-services';
import { useCharacterReferenceDeleteWarning } from '@hooks/data/personas/use-character-reference-delete-warning/use-character-reference-delete-warning';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useEnhanceUpscale } from '@hooks/ui/ingredient/use-enhance-upscale/use-enhance-upscale';
import {
  getVideoExtendAvailability,
  getVideoExtendDurationOptions,
  getVideoExtendModelOptions,
  getVideoExtendQuote,
} from '@hooks/ui/ingredient/use-ingredient-actions/video-extend-admission.util';
import { useVideoVersionActions } from '@hooks/ui/ingredient/use-video-version-actions/use-video-version-actions';
import {
  executeSilentWithActionState,
  executeWithActionState,
  withServiceOperation,
} from '@hooks/utils/service-operation/service-operation.util';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { useSocketManager } from '@hooks/utils/use-socket-manager/use-socket-manager';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

type AssetStatusSocketPayload = {
  assetId?: string | number;
  metadata?: unknown;
  status?: string;
};

/**
 * Options for the useIngredientActions hook
 */
export interface UseIngredientActionsOptions {
  scopeKey?: string;
  onArchived?: (ingredient: IIngredient) => void;
  /** Runs, in place of onRefresh, once this hook has trashed the asset. */
  onDeleted?: (ingredient: IIngredient) => void;
  onDeleteIngredient?: (ingredient: IIngredient) => void | Promise<void>;
  /** Runs, in place of onRefresh, once the asset is out of Trash. */
  onRestored?: (ingredient: IIngredient) => void;
  onPublishIngredient?: (ingredient: IIngredient) => void;
  onRefresh?: () => void | Promise<void>;
  initialPortraiting?: boolean;
  initialGeneratingCaptions?: boolean;
  onConvertToVideo?: (ingredient: IIngredient) => void;
  onUseAsVideoReference?: (ingredient: IIngredient) => void;
  onSeeDetails?: (ingredient: IIngredient) => void | Promise<void>;
  onUpdateSharing?: (
    ingredient: IIngredient,
    field: string,
    value: boolean | string,
  ) => void | Promise<void>;
  onUpdateMetadata?: (
    ingredient: IIngredient,
    field: string,
    value: string,
  ) => void | Promise<void>;
  onUpdateParent?: (
    ingredient: IIngredient,
    parentId: string | null,
  ) => void | Promise<void>;
  onShare?: (ingredient: IIngredient) => void | Promise<void>;
  onCopyPrompt?: (ingredient: IIngredient) => void | Promise<void>;
  onReprompt?: (ingredient: IIngredient) => void | Promise<void>;
}

export interface VideoExtendModelOption {
  cost: number;
  costPerUnit?: number;
  defaultDuration?: number;
  durations?: readonly number[];
  key: string;
  label: string;
  minCost?: number;
  pricingType?: string;
}

export interface VideoExtendSelection {
  cost: number;
  duration: number;
  model: string;
  prompt: string;
}

export interface VideoExtendConfirmData {
  ingredient: IIngredient;
  modelOptions: VideoExtendModelOption[];
}

export function useIngredientActions({
  scopeKey,
  onArchived,
  onDeleted,
  onDeleteIngredient,
  onRestored,
  onPublishIngredient,
  onRefresh,
  initialPortraiting = false,
  initialGeneratingCaptions = false,
  onConvertToVideo,
  onUseAsVideoReference,
  onSeeDetails,
  onUpdateSharing,
  onUpdateMetadata,
  onUpdateParent,
  onShare,
  onCopyPrompt,
  onReprompt,
}: UseIngredientActionsOptions = {}) {
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );
  const clipboardService = useMemo(() => ClipboardService.getInstance(), []);
  const { brandId, organizationId } = useBrand();
  const { videoModels } = useElements();
  const transformScopeKey =
    scopeKey ?? JSON.stringify([brandId, organizationId]);
  const transformOwner = useRef({ key: transformScopeKey, epoch: 0 });
  if (transformOwner.current.key !== transformScopeKey)
    transformOwner.current = {
      key: transformScopeKey,
      epoch: transformOwner.current.epoch + 1,
    };
  const extendOwner = useRef({
    brandId,
    organizationId,
    videoModels,
    isMounted: true,
  });
  extendOwner.current = {
    brandId,
    organizationId,
    videoModels,
    isMounted: extendOwner.current.isMounted,
  };
  const activeExtendConfirmation = useRef<VideoExtendConfirmData | null>(null);
  const isSubmittingExtension = useRef(false);
  const pendingExtendSource = useRef<{ id: string; epoch: number } | null>(
    null,
  );
  const confirmedExtendScope = useRef({
    brandId,
    organizationId,
    epoch: transformOwner.current.epoch,
  });
  const { href } = useOrgUrl();
  const { subscribe } = useSocketManager();

  // Track pending asset uploads for websocket updates
  const [pendingAssetId, setPendingAssetId] = useState<string | null>(null);
  const [pendingAssetCategory, setPendingAssetCategory] =
    useState<AssetCategory | null>(null);

  const { getIngredientsService, getVideosService, getImagesService } =
    useIngredientServices();

  const getAssetsService = useAuthedService((token: string) =>
    AssetsService.getInstance(token),
  );

  const confirmModal = useOptionalConfirmModal();
  const getCharacterReferenceWarning = useCharacterReferenceDeleteWarning();

  // UI state
  const [showActions, setShowActions] = useState(false);
  const [extendConfirmData, setExtendConfirmData] =
    useState<VideoExtendConfirmData | null>(null);

  // Loading states with proper TypeScript typing
  const [actionStates, setActionStates] = useState<MasonryActionStates>({
    isAddingTextOverlay: false,
    isCloning: false,
    isConverting: false,
    isConvertingToVideo: false,
    isDeleting: false,
    isExtending: false,
    isDownloading: false,
    isEnhancing: false,
    isGeneratingCaptions: initialGeneratingCaptions,
    isLandscaping: false,
    isMarkingArchived: false,
    isMarkingRejected: false,
    isMarkingValidated: false,
    isMirroring: false,
    isPortraiting: initialPortraiting,
    isPublishing: false,
    isRestoring: false,
    isReversing: false,
    isSettingAsBanner: false,
    isSettingAsLogo: false,
    isSquaring: false,
    isUpscaling: false,
    isVoting: false,
  });

  // Extracted enhance/upscale concern into dedicated hook
  const {
    handleUpscale,
    getUpscaleAvailability,
    upscalingSourceId,
    handleEnhance,
    upscaleConfirmData,
    executeUpscale,
    clearUpscaleConfirm,
  } = useEnhanceUpscale({
    scopeKey: transformScopeKey,
    getImagesService,
    getVideosService,
    onRefresh,
    setActionStates,
  });

  const { handleMirror, handleReverse } = useVideoVersionActions({
    getVideosService,
    notificationsService,
    onRefresh,
    setActionStates,
  });

  // AbortControllers for request cancellation
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());

  // use-effect-audit: ignore releases timers, requests or subscriptions on unmount
  useEffect(() => {
    extendOwner.current.isMounted = true;
    return () => {
      extendOwner.current.isMounted = false;
      activeExtendConfirmation.current = null;
      abortControllersRef.current.forEach((controller) => {
        controller.abort();
      });
    };
  }, []);

  // Parent components can watch upscaleConfirmData
  // and call openConfirm from useConfirmModal hook to display the modal.

  const handleExtend = useCallback(
    (ingredient: IIngredient) => {
      if (!isVideoIngredient(ingredient)) {
        return notificationsService.error('Can only extend videos');
      }
      if (
        ingredient.status !== IngredientStatus.GENERATED &&
        ingredient.status !== IngredientStatus.VALIDATED
      ) {
        return notificationsService.error(
          'Only completed videos can be extended',
        );
      }
      if (
        !extendOwner.current.isMounted ||
        isSubmittingExtension.current ||
        transformOwner.current.key !== transformScopeKey
      )
        return;
      activeExtendConfirmation.current = null;
      setExtendConfirmData(null);
      const modelOptions = getVideoExtendModelOptions(ingredient, videoModels);
      if (modelOptions.length === 0) {
        return notificationsService.error(
          'Video extension support or pricing unavailable. Refresh models before continuing.',
        );
      }
      const confirmation = { ingredient: { ...ingredient }, modelOptions };
      confirmedExtendScope.current = {
        brandId,
        organizationId,
        epoch: transformOwner.current.epoch,
      };
      activeExtendConfirmation.current = confirmation;
      setExtendConfirmData(confirmation);
    },
    [
      brandId,
      organizationId,
      notificationsService,
      videoModels,
      transformScopeKey,
    ],
  );

  useResetOnChange([transformScopeKey], () => {
    activeExtendConfirmation.current = null;
    setExtendConfirmData(null);
  });

  const getExtendAvailability = useCallback(
    (ingredient: IIngredient) => {
      if (
        !isVideoIngredient(ingredient) ||
        (ingredient.status !== IngredientStatus.GENERATED &&
          ingredient.status !== IngredientStatus.VALIDATED)
      )
        return { isAvailable: false, reason: 'sourceUnavailable' as const };
      if (isSubmittingExtension.current)
        return { isAvailable: false, reason: 'pending' as const };
      return getVideoExtendAvailability(ingredient, videoModels);
    },
    [videoModels],
  );

  const clearExtendConfirm = useCallback(() => {
    activeExtendConfirmation.current = null;
    setExtendConfirmData(null);
  }, []);

  const executeExtend = useCallback(
    async (selection: VideoExtendSelection) => {
      if (
        !extendConfirmData ||
        activeExtendConfirmation.current !== extendConfirmData ||
        isSubmittingExtension.current
      )
        return;
      const ingredient = extendConfirmData.ingredient;
      const confirmedScope = confirmedExtendScope.current;
      const { model, duration, prompt, cost } = selection;
      const option = extendConfirmData.modelOptions.find(
        (candidate) => candidate.key === model,
      );
      const expectedCost = option
        ? getVideoExtendQuote(option, duration)
        : null;
      const isStillConfirmed = () => {
        const owner = extendOwner.current;
        const current = owner.videoModels.find(
          (candidate) => candidate.key === model,
        );
        const capability = current ? getModelCapability(current) : null;
        if (
          !owner.isMounted ||
          transformOwner.current.epoch !== confirmedScope.epoch ||
          owner.brandId !== confirmedScope.brandId ||
          owner.organizationId !== confirmedScope.organizationId ||
          !current ||
          !option ||
          capability?.category !== ModelCategory.VIDEO ||
          (!hasNativeExtend(model, capability) && capability.maxReferences < 1)
        )
          return false;
        return (
          current.cost === option.cost &&
          current.costPerUnit === option.costPerUnit &&
          current.minCost === option.minCost &&
          current.pricingType === option.pricingType &&
          getVideoExtendDurationOptions({
            ...option,
            durations: capability.durations,
          }).includes(duration) &&
          expectedCost !== null &&
          expectedCost === cost
        );
      };
      if (!isStillConfirmed() || typeof prompt !== 'string' || !prompt.trim()) {
        return notificationsService.error(
          'Video extension model, settings or price changed. Review a new quote before continuing.',
        );
      }
      isSubmittingExtension.current = true;
      pendingExtendSource.current = {
        id: ingredient.id,
        epoch: confirmedScope.epoch,
      };
      activeExtendConfirmation.current = null;
      setExtendConfirmData(null);
      try {
        await executeSilentWithActionState({
          errorMessage: 'Failed to extend video',
          onSuccess: async () => {
            if (
              extendOwner.current.isMounted &&
              transformOwner.current.epoch === confirmedScope.epoch
            )
              await onRefresh?.();
          },
          operation: async () => {
            const service = (await getVideosService()) as VideosService;
            if (!isStillConfirmed())
              throw new Error(
                'Video extension model, settings or price changed',
              );
            return service.postExtend(ingredient.id, {
              duration,
              model,
              prompt,
            });
          },
          setActionStates,
          stateKey: 'isExtending',
          url: `POST /videos/${ingredient.id}/extend`,
        });
      } finally {
        isSubmittingExtension.current = false;
        pendingExtendSource.current = null;
      }
    },
    [extendConfirmData, getVideosService, notificationsService, onRefresh],
  );

  // use-effect-audit: ignore subscribes to the asset-status websocket (set as logo/banner)
  useEffect(() => {
    if (!pendingAssetId || !pendingAssetCategory) {
      return;
    }

    const unsubscribe = subscribe<AssetStatusSocketPayload>(
      'asset-status',
      (data) => {
        const { assetId, status, metadata } = data;

        logger.info(
          'Asset status websocket event received in use-ingredient-actions',
          {
            assetId,
            metadata,
            pendingAssetId,
            status,
          },
        );

        // Only process if this is our pending asset
        if (String(assetId) !== String(pendingAssetId)) {
          return;
        }

        if (status === 'completed') {
          setActionStates((prev) => ({
            ...prev,
            isSettingAsBanner: false,
            isSettingAsLogo: false,
          }));

          if (onRefresh) {
            void onRefresh();
          }

          setPendingAssetId(null);
          setPendingAssetCategory(null);
        } else if (status === 'failed') {
          setActionStates((prev) => ({
            ...prev,
            isSettingAsBanner: false,
            isSettingAsLogo: false,
          }));

          notificationsService.error(
            `Failed to set as ${pendingAssetCategory === AssetCategory.BANNER ? 'banner' : 'logo'}`,
          );

          setPendingAssetId(null);
          setPendingAssetCategory(null);
        }
      },
    );

    return () => {
      unsubscribe();
    };
  }, [
    pendingAssetId,
    pendingAssetCategory,
    subscribe,
    notificationsService,
    onRefresh,
  ]);

  const handlePublish = useCallback(
    async (ingredient: IIngredient) => {
      if (onPublishIngredient) {
        onPublishIngredient(ingredient);
      }
    },
    [onPublishIngredient],
  );

  const handleMarkArchived = useCallback(
    async (ingredient: IIngredient) => {
      if (ingredient.status === IngredientStatus.ARCHIVED) {
        return;
      }

      await executeSilentWithActionState<unknown, MasonryActionStates>({
        errorMessage: 'Failed to archive ingredient',
        onSuccess: onArchived ? () => onArchived(ingredient) : onRefresh,
        operation: async () => {
          const service = await getIngredientsService();
          return service.patch(ingredient.id, {
            status: IngredientStatus.ARCHIVED,
          });
        },
        setActionStates,
        stateKey: 'isMarkingArchived',
        url: `PATCH /ingredients/${ingredient.id} [status: archived]`,
      });
    },
    [onArchived, onRefresh, getIngredientsService],
  );

  const handleMarkValidated = useCallback(
    async (ingredient: IIngredient) => {
      if (ingredient.status === IngredientStatus.VALIDATED) {
        return;
      }

      await executeSilentWithActionState<unknown, MasonryActionStates>({
        errorMessage: 'Failed to mark as validated',
        onSuccess: onRefresh,
        operation: async () => {
          const service = await getIngredientsService();
          return service.patch(ingredient.id, {
            status: IngredientStatus.VALIDATED,
          });
        },
        setActionStates,
        stateKey: 'isMarkingValidated',
        url: `PATCH /ingredients/${ingredient.id} [status: validated]`,
      });
    },
    [onRefresh, getIngredientsService],
  );

  const handleMarkRejected = useCallback(
    async (ingredient: IIngredient) => {
      if (ingredient.status === IngredientStatus.REJECTED) {
        return;
      }

      await executeSilentWithActionState<unknown, MasonryActionStates>({
        errorMessage: 'Failed to reject ingredient',
        onSuccess: onRefresh,
        operation: async () => {
          const service = await getIngredientsService();
          return service.patch(ingredient.id, {
            status: IngredientStatus.REJECTED,
          });
        },
        setActionStates,
        stateKey: 'isMarkingRejected',
        url: `PATCH /ingredients/${ingredient.id} [status: rejected]`,
      });
    },
    [onRefresh, getIngredientsService],
  );

  // Note: upscale handlers moved to useEnhanceUpscale

  const handleClone = useCallback(
    async (ingredient: IIngredient) => {
      await executeSilentWithActionState<unknown, MasonryActionStates>({
        errorMessage: 'Failed to clone ingredient',
        onSuccess: onRefresh,
        operation: async () => {
          const service = await getIngredientsService();
          return service.postClone(ingredient.id);
        },
        setActionStates,
        stateKey: 'isCloning',
        url: `POST /ingredients/${ingredient.id}/clone`,
      });
    },
    [onRefresh, getIngredientsService],
  );

  const handleRestore = useCallback(
    async (ingredient: IIngredient) => {
      const url = 'POST /ingredients/restore';
      setActionStates((prev) => ({ ...prev, isRestoring: true }));

      try {
        const service = await getIngredientsService();
        const { restored } = await service.bulkRestore([ingredient.id]);
        if (!restored.includes(ingredient.id)) {
          notificationsService.error('This item can’t be restored');
          return;
        }

        logger.info(`${url} success`);
        notificationsService.success('Restored from Trash');
        if (onRestored) {
          onRestored(ingredient);
        } else {
          await onRefresh?.();
        }
      } catch (error: unknown) {
        logger.error(`${url} failed`, error);
        notificationsService.error('Failed to restore ingredient');
      } finally {
        setActionStates((prev) => ({ ...prev, isRestoring: false }));
      }
    },
    [getIngredientsService, notificationsService, onRefresh, onRestored],
  );

  const handleDelete = useCallback(
    async (ingredient: IIngredient) => {
      const url = `DELETE /ingredients/${ingredient.id}`;
      if (onDeleteIngredient) {
        setActionStates((prev) => ({ ...prev, isDeleting: true }));

        try {
          await onDeleteIngredient(ingredient);
          setActionStates((prev) => ({ ...prev, isDeleting: false }));
        } catch (error: unknown) {
          notificationsService.error('Failed to delete ingredient');
          logger.error(`${url} failed`, error);
          setActionStates((prev) => ({ ...prev, isDeleting: false }));
        }
      } else {
        const deleteIngredient = async () => {
          setActionStates((prev) => ({ ...prev, isDeleting: true }));

          try {
            const service = await getIngredientsService();
            await service.delete(ingredient.id);

            logger.info(`${url} success`);

            if (onDeleted) {
              onDeleted(ingredient);
            } else if (onRefresh) {
              await onRefresh();
            }

            notificationsService.success('Ingredient deleted successfully');
            setActionStates((prev) => ({ ...prev, isDeleting: false }));
          } catch (error: unknown) {
            logger.error(`${url} failed`, error);
            notificationsService.error('Failed to delete ingredient');
            setActionStates((prev) => ({ ...prev, isDeleting: false }));
          }
        };

        // A character that keeps this asset as a reference image loses it on
        // delete, so that case asks first. Any other asset deletes as before,
        // as does any surface without the global confirm dialog.
        const characterReferenceWarning = confirmModal
          ? await getCharacterReferenceWarning([ingredient.id])
          : undefined;

        if (characterReferenceWarning === null) {
          return;
        }

        if (!confirmModal || !characterReferenceWarning) {
          await deleteIngredient();
          return;
        }

        confirmModal.openConfirm({
          children: characterReferenceWarning,
          confirmLabel: 'Move to Trash',
          isError: true,
          label: 'Move to Trash',
          message: 'Move this asset to Trash? You can restore it later.',
          onConfirm: deleteIngredient,
        });
      }
    },
    [
      onDeleted,
      onDeleteIngredient,
      getCharacterReferenceWarning,
      getIngredientsService,
      notificationsService,
      onRefresh,
      confirmModal,
    ],
  );

  const handleDownload = useCallback(
    async (ingredient: IIngredient) => {
      setActionStates((prev) => ({ ...prev, isDownloading: true }));

      try {
        const service = await getIngredientsService();
        await service.downloadOriginal(ingredient);
        notificationsService.success('Download started');
      } catch (error) {
        logger.error('Failed to download ingredient', error);
        notificationsService.error('Download failed');
      } finally {
        setActionStates((prev) => ({ ...prev, isDownloading: false }));
      }
    },
    [getIngredientsService, notificationsService],
  );

  const handlePortrait = useCallback(
    async (ingredient: IIngredient) => {
      await executeSilentWithActionState<unknown, MasonryActionStates>({
        errorMessage: 'Portrait conversion failed',
        onSuccess: onRefresh,
        operation: async () => {
          const service =
            ingredient.category === IngredientCategory.VIDEO
              ? ((await getVideosService()) as VideosService)
              : await getImagesService();
          return service.postReframe(ingredient.id, {
            format: IngredientFormat.PORTRAIT,
          });
        },
        setActionStates,
        stateKey: 'isPortraiting',
        url: `POST /${IngredientEndpoints.getEndpointFromTypeOrPath(ingredient.category)}/${ingredient.id}/reframe [portrait]`,
      });
    },
    [onRefresh, getVideosService, getImagesService],
  );

  const handleSquare = useCallback(
    async (ingredient: IIngredient) => {
      await executeSilentWithActionState<unknown, MasonryActionStates>({
        errorMessage: 'Square conversion failed',
        onSuccess: onRefresh,
        operation: async () => {
          const service =
            ingredient.category === IngredientCategory.VIDEO
              ? ((await getVideosService()) as VideosService)
              : await getImagesService();
          return service.postReframe(ingredient.id, {
            format: IngredientFormat.SQUARE,
          });
        },
        setActionStates,
        stateKey: 'isSquaring',
        url: `POST /${IngredientEndpoints.getEndpointFromTypeOrPath(ingredient.category)}/${ingredient.id}/reframe [square]`,
      });
    },
    [onRefresh, getVideosService, getImagesService],
  );

  const handleLandscape = useCallback(
    async (ingredient: IIngredient) => {
      await executeSilentWithActionState<unknown, MasonryActionStates>({
        errorMessage: 'Landscape conversion failed',
        onSuccess: onRefresh,
        operation: async () => {
          const service =
            ingredient.category === IngredientCategory.VIDEO
              ? ((await getVideosService()) as VideosService)
              : await getImagesService();
          return service.postReframe(ingredient.id, {
            format: IngredientFormat.LANDSCAPE,
          });
        },
        setActionStates,
        stateKey: 'isLandscaping',
        url: `POST /${IngredientEndpoints.getEndpointFromTypeOrPath(ingredient.category)}/${ingredient.id}/reframe [landscape]`,
      });
    },
    [onRefresh, getVideosService, getImagesService],
  );

  const handleConvertToGif = useCallback(
    async (ingredient: IIngredient) => {
      if (!isVideoIngredient(ingredient)) {
        return notificationsService.error('Can only convert videos to GIF');
      }

      await executeSilentWithActionState<unknown, MasonryActionStates>({
        errorMessage: 'Failed to convert to GIF',
        onSuccess: onRefresh,
        operation: async () => {
          const service = (await getVideosService()) as VideosService;
          return service.postGif(ingredient.id);
        },
        setActionStates,
        stateKey: 'isConverting',
        url: `POST /videos/${ingredient.id}/gif`,
      });
    },
    [onRefresh, getVideosService, notificationsService],
  );

  /**
   * NOTE: This hook cannot directly use Next.js router because hooks don't have access to it.
   * The parent component should pass onConvertToVideo callback that opens ModalImageToVideo
   */
  const handleConvertToVideo = useCallback(
    async (ingredient: IIngredient) => {
      if (onConvertToVideo) {
        return onConvertToVideo(ingredient);
      }

      if (!isImageIngredient(ingredient)) {
        return notificationsService.error('Can only convert images to video');
      }

      // If no callback provided, this functionality won't work properly
      // The parent component must provide onConvertToVideo that opens ModalImageToVideo
      notificationsService.error(
        'Conversion not configured. Please contact support.',
      );
    },
    [onConvertToVideo, notificationsService],
  );

  /**
   * NOTE: This hook cannot directly use Next.js router because hooks don't have access to it.
   * The parent component should pass onUseAsVideoReference callback that uses router.push()
   */
  const handleUseAsVideoReference = useCallback(
    async (ingredient: IIngredient) => {
      if (onUseAsVideoReference) {
        return onUseAsVideoReference(ingredient);
      }

      if (!isImageIngredient(ingredient)) {
        return notificationsService.error(
          'Can only use images as video reference',
        );
      }

      // If no callback provided, this functionality won't work properly
      // The parent component must provide onUseAsVideoReference that uses router.push()
      notificationsService.error(
        'Navigation not configured. Please contact support.',
      );
    },
    [onUseAsVideoReference, notificationsService],
  );

  const handleVote = useCallback(
    async (ingredient: IIngredient) => {
      const endpoint = ingredient.hasVoted ? 'unvote' : 'vote';
      const willHaveVoted = !ingredient.hasVoted;

      await executeWithActionState<unknown, MasonryActionStates>({
        errorMessage: 'Failed to vote',
        operation: async () => {
          const service = await getIngredientsService();
          await (endpoint === 'unvote'
            ? service.unvote(ingredient.id)
            : service.vote(ingredient.id));
          // Optimistically update the vote state
          ingredient.hasVoted = willHaveVoted;
          ingredient.totalVotes =
            (ingredient.totalVotes || 0) + (willHaveVoted ? 1 : -1);
        },
        setActionStates,
        stateKey: 'isVoting',
        successMessage: willHaveVoted ? 'Voted successfully' : 'Vote removed',
        url: `${endpoint === 'unvote' ? 'DELETE' : 'POST'} /votes`,
      });
    },
    [getIngredientsService],
  );

  const handleGenerateCaptions = useCallback(
    async (ingredient: IIngredient) => {
      if (!isVideoIngredient(ingredient)) {
        return notificationsService.error(
          'Can only generate captions for videos',
        );
      }

      await executeSilentWithActionState<unknown, MasonryActionStates>({
        errorMessage: 'Failed to generate captions',
        onSuccess: onRefresh,
        operation: async () => {
          const service = (await getVideosService()) as VideosService;
          return service.postCaptions(ingredient.id, 'captions');
        },
        setActionStates,
        stateKey: 'isGeneratingCaptions',
        url: `POST /videos/${ingredient.id}/captions`,
      });
    },
    [onRefresh, getVideosService, notificationsService],
  );

  const handleAddTextOverlay = useCallback(
    async (ingredient: IIngredient) => {
      if (!isVideoIngredient(ingredient)) {
        return notificationsService.error(
          'Can only add text overlay to videos',
        );
      }

      openModal(ModalEnum.TEXT_OVERLAY);
    },
    [notificationsService],
  );

  // Note: enhance handlers moved to useEnhanceUpscale

  const handleSetAsLogo = useCallback(
    async (ingredient: IIngredient) => {
      if (!brandId) {
        return notificationsService.error('No brand selected');
      }

      if (!ingredient.id) {
        return notificationsService.error('Ingredient ID is required');
      }

      setActionStates((prev) => ({ ...prev, isSettingAsLogo: true }));
      const url = `POST /assets/from-ingredient [logo from image]`;

      try {
        const assetsService = await getAssetsService();
        const response = await assetsService.postFromIngredient({
          category: AssetCategory.LOGO,
          ingredientId: ingredient.id,
          parentId: brandId,
        });

        logger.info(`${url} success`);

        setActionStates((prev) => ({ ...prev, isSettingAsLogo: false }));

        if (response?.id) {
          setPendingAssetId(response.id);
          setPendingAssetCategory(AssetCategory.LOGO);
        }

        notificationsService.success('Logo set successfully');

        if (onRefresh) {
          await onRefresh();
        }
      } catch (error: unknown) {
        logger.error(`${url} failed`, error);
        notificationsService.error('Failed to set as logo');
        setActionStates((prev) => ({ ...prev, isSettingAsLogo: false }));
        setPendingAssetId(null);
        setPendingAssetCategory(null);
      }
    },
    [brandId, onRefresh, getAssetsService, notificationsService],
  );

  const handleSetAsBanner = useCallback(
    async (ingredient: IIngredient) => {
      if (!brandId) {
        return notificationsService.error('No brand selected');
      }

      if (!ingredient.id) {
        return notificationsService.error('Ingredient ID is required');
      }

      setActionStates((prev) => ({ ...prev, isSettingAsBanner: true }));
      const url = `POST /assets/from-ingredient [banner from image]`;

      try {
        const service = await getAssetsService();
        const data = await service.postFromIngredient({
          category: AssetCategory.BANNER,
          ingredientId: ingredient.id,
          parentId: brandId,
        });

        logger.info(`${url} success`);

        setActionStates((prev) => ({ ...prev, isSettingAsBanner: false }));

        if (data?.id) {
          setPendingAssetId(data.id);
          setPendingAssetCategory(AssetCategory.BANNER);
        }

        notificationsService.success('Banner set successfully');

        if (onRefresh) {
          await onRefresh();
        }
      } catch (error: unknown) {
        logger.error(`${url} failed`, error);
        notificationsService.error('Failed to set as banner');

        setActionStates((prev) => ({ ...prev, isSettingAsBanner: false }));
        setPendingAssetId(null);
        setPendingAssetCategory(null);
      }
    },
    [brandId, onRefresh, getAssetsService, notificationsService],
  );

  const handleShare = useCallback(
    async (ingredient: IIngredient) => {
      if (onShare) {
        return await onShare(ingredient);
      }

      if (!ingredient?.category) {
        return;
      }

      try {
        // Deep link into the Library surface that lists this asset category.
        const url = `${EnvironmentService.apps.app}${href(
          createLibraryAssetRoute(ingredient.category, ingredient.id),
        )}`;
        await clipboardService.copyToClipboard(url, {
          errorMessage: 'Failed to copy link',
          successMessage: 'Link copied to clipboard',
        });
      } catch (error: unknown) {
        logger.error('Failed to share ingredient', error);
        notificationsService.error('Failed to copy link');
      }
    },
    [clipboardService, href, notificationsService, onShare],
  );

  const handleCopyPrompt = useCallback(
    async (ingredient: IIngredient) => {
      if (onCopyPrompt) {
        return await onCopyPrompt(ingredient);
      }

      if (!ingredient?.promptText) {
        return notificationsService.info('No prompt to copy');
      }

      try {
        await clipboardService.copyToClipboard(ingredient.promptText, {
          errorMessage: 'Failed to copy prompt',
          successMessage: 'Prompt copied to clipboard',
        });
      } catch (error: unknown) {
        logger.error('Failed to copy prompt', error);
        notificationsService.error('Failed to copy prompt');
      }
    },
    [clipboardService, notificationsService, onCopyPrompt],
  );

  const handleReprompt = useCallback(
    async (ingredient: IIngredient) => {
      if (onReprompt) {
        return await onReprompt(ingredient);
      }
    },
    [onReprompt],
  );

  const handleSeeDetails = useCallback(
    async (ingredient: IIngredient) => {
      if (onSeeDetails) {
        return await onSeeDetails(ingredient);
      }
    },
    [onSeeDetails],
  );

  const handleUpdateSharing = useCallback(
    async (ingredient: IIngredient, field: string, value: boolean | string) => {
      if (onUpdateSharing) {
        return await onUpdateSharing(ingredient, field, value);
      }

      await withServiceOperation({
        errorMessage: 'Failed to update sharing settings',
        onSuccess: onRefresh,
        operation: async () => {
          const service = await getIngredientsService();
          return service.patch(ingredient.id, { [field]: value } as Record<
            string,
            unknown
          >);
        },
        successMessage: 'Sharing settings updated',
        url: `PATCH /ingredients/${ingredient.id} [${field}]`,
      });
    },
    [onRefresh, onUpdateSharing, getIngredientsService],
  );

  const handleUpdateMetadata = useCallback(
    async (ingredient: IIngredient, field: string, value: string) => {
      if (onUpdateMetadata) {
        return await onUpdateMetadata(ingredient, field, value);
      }

      const isEditable = field === 'label' || field === 'description';
      if (
        !isEditable ||
        !ingredient?.metadata ||
        typeof ingredient.metadata !== 'object'
      ) {
        return;
      }

      await withServiceOperation({
        errorMessage: 'Failed to update metadata',
        onSuccess: onRefresh,
        operation: async () => {
          const service = await getIngredientsService();
          const patch =
            field === 'label' ? { label: value } : { description: value };
          return service.patchMetadata(ingredient.id, patch);
        },
        successMessage: 'Metadata updated successfully',
        url: `PATCH /ingredients/${ingredient.id}/metadata [${field}]`,
      });
    },
    [onRefresh, onUpdateMetadata, getIngredientsService],
  );

  const handleUpdateParent = useCallback(
    async (ingredient: IIngredient, parentId: string | null) => {
      if (onUpdateParent) {
        return await onUpdateParent(ingredient, parentId);
      }

      await withServiceOperation({
        errorMessage: 'Failed to update parent relationship',
        onSuccess: onRefresh,
        operation: async () => {
          const service = await getIngredientsService();
          return service.patch(ingredient.id, {
            parent: parentId ? parentId : undefined,
          });
        },
        successMessage: 'Parent relationship updated',
        url: `PATCH /ingredients/${ingredient.id} [parent]`,
      });
    },
    [onRefresh, onUpdateParent, getIngredientsService],
  );

  const extendingSourceId =
    pendingExtendSource.current?.epoch === transformOwner.current.epoch
      ? pendingExtendSource.current.id
      : undefined;

  return {
    ...(upscalingSourceId ? { upscalingSourceId } : {}),
    ...(extendingSourceId ? { extendingSourceId } : {}),
    getUpscaleAvailability,
    getExtendAvailability,
    actionStates,
    clearExtendConfirm,
    clearUpscaleConfirm,
    executeExtend,
    executeUpscale,
    handlers: {
      handleAddTextOverlay,
      handleClone,
      handleConvertToGif,
      handleConvertToVideo,
      handleCopyPrompt,
      handleDelete,
      handleDownload,
      handleEnhance,
      handleExtend,
      handleGenerateCaptions,
      handleLandscape,
      handleMarkArchived,
      handleMarkRejected,
      handleMarkValidated,
      handleMirror,
      handlePortrait,
      handlePublish,
      handleReprompt,
      handleRestore,
      handleReverse,
      handleSeeDetails,
      handleSetAsBanner,
      handleSetAsLogo,
      handleShare,
      handleSquare,
      handleUpdateMetadata,
      handleUpdateParent,
      handleUpdateSharing,
      handleUpscale,
      handleUseAsVideoReference,
      handleVote,
    },
    loadingStates: {
      isAddingTextOverlay: actionStates.isAddingTextOverlay,
      isCloning: actionStates.isCloning,
      isConverting: actionStates.isConverting,
      isConvertingToVideo: actionStates.isConvertingToVideo,
      isDeleting: actionStates.isDeleting,
      isDownloading: actionStates.isDownloading,
      isEnhancing: actionStates.isEnhancing,
      isExtending: actionStates.isExtending,
      isGeneratingCaptions: actionStates.isGeneratingCaptions,
      isLandscaping: actionStates.isLandscaping,
      isMarkingArchived: actionStates.isMarkingArchived,
      isMarkingRejected: actionStates.isMarkingRejected,
      isMarkingValidated: actionStates.isMarkingValidated,
      isMirroring: actionStates.isMirroring,
      isPortraiting: actionStates.isPortraiting,
      isPublishing: actionStates.isPublishing,
      isRestoring: actionStates.isRestoring,
      isReversing: actionStates.isReversing,
      isSettingAsBanner: actionStates.isSettingAsBanner,
      isSettingAsLogo: actionStates.isSettingAsLogo,
      isSquaring: actionStates.isSquaring,
      isUpscaling: actionStates.isUpscaling,
      isVoting: actionStates.isVoting,
    },
    setActionStates,
    setShowActions,
    showActions,
    extendConfirmData:
      confirmedExtendScope.current.epoch === transformOwner.current.epoch
        ? extendConfirmData
        : null,
    // Upscale confirm modal data
    upscaleConfirmData,
  };
}

export default useIngredientActions;
