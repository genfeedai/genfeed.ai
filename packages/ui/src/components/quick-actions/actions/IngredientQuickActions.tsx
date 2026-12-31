'use client';

import {
  ButtonVariant,
  ComponentSize,
  INGREDIENT_READY_STATUSES,
  IngredientCategory,
  IngredientFormat,
  IngredientStatus,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  ELEMENT_SOURCE_PARAM,
  WATERMARK_EXPORT_ERROR_NAME,
} from '@genfeedai/contracts/constants';
import type {
  IActionHandlers,
  ILoadingStates,
  IQuickAction,
} from '@genfeedai/contracts/interfaces/ui/quick-actions.interface';
import {
  cn,
  FLOATING_PANEL_SURFACE,
} from '@genfeedai/helpers/formatting/cn/cn.util';
import { isVideoIngredient } from '@genfeedai/helpers/media/ingredient-type.helper';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { useCanManageAsset } from '@genfeedai/hooks/ui/ingredient/use-can-manage-asset/use-can-manage-asset';
import type { StudioQuickActionsProps } from '@genfeedai/props/studio/studio.props';
import { IngredientsService } from '@genfeedai/services/content/ingredients.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { useStoryboardEntry } from '@hooks/ui/use-storyboard-entry/use-storyboard-entry';
import SaveAsCharacter from '@ui/characters/SaveAsCharacter';
import { Button } from '@ui/primitives/button';
import QuickActionButton from '@ui/quick-actions/button/QuickActionButton';
import { useQuickActions } from '@ui/quick-actions/hooks/use-quick-actions/use-quick-actions';
import QuickActionsMenu from '@ui/quick-actions/menu/QuickActionsMenu';
import {
  QUICK_ACTION_COMPACT_TRIGGER_CLASS,
  QUICK_ACTION_TRIGGER_CLASS,
  QUICK_ACTION_TRIGGER_SIZE_CLASS,
} from '@ui/quick-actions/quick-actions.constants';
import { MEDIA_ACTION_GROUP } from '@ui/styles/media-actions';
import { Download, Maximize2, Pencil, Shapes } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef, useState } from 'react';
import IngredientContextActions from './IngredientContextActions';

type Exhaustive<T> = {
  [K in keyof T]: T[K] | undefined;
} & Record<keyof T, unknown>;

const WATERMARK_CATEGORIES = new Set<IngredientCategory>([
  IngredientCategory.IMAGE,
  IngredientCategory.IMAGE_EDIT,
  IngredientCategory.VIDEO,
  IngredientCategory.VIDEO_EDIT,
]);

const CHARACTER_SAVE_CATEGORIES = new Set<IngredientCategory>([
  IngredientCategory.IMAGE,
  IngredientCategory.IMAGE_EDIT,
]);

function pickActionHandlers(
  props: StudioQuickActionsProps,
  canManage: boolean,
  canCreateStoryboard: boolean,
  createStoryboardFromAsset: IActionHandlers['onRemixVideo'],
): Exhaustive<IActionHandlers> {
  return {
    onAddCaptions: props.onAddCaptions,
    onAddTextOverlay: props.onAddTextOverlay,
    onClone: props.onClone,
    onConvertToGif: props.onConvertToGif,
    onConvertToVideo: props.onConvertToVideo,
    onCopy: props.onCopy,
    onCreateVariation: props.onCreateVariation,
    onDelete: canManage ? props.onDelete : undefined,
    onDownload: props.onDownload,
    onExtend: props.onExtend,
    onGenerateCaptions: props.onGenerateCaptions,
    onLandscape: props.onLandscape,
    onMarkArchived: props.onMarkArchived,
    onMarkRejected: props.onMarkRejected,
    onMarkValidated: props.onMarkValidated,
    onMirror: props.onMirror,
    onMultiply: props.onMultiply,
    onOpenInEditor: props.onOpenInEditor,
    onPortrait: props.onPortrait,
    onPublish: props.onPublish,
    onRemixVideo: canCreateStoryboard ? createStoryboardFromAsset : undefined,
    onRename: props.onRename,
    onRepostVariant: props.onRepostVariant,
    onResize: props.onResize,
    onRestore: canManage ? props.onRestore : undefined,
    onReverse: props.onReverse,
    onSeeDetails: props.onSeeDetails,
    onSetAsBanner: props.onSetAsBanner,
    onSetAsLogo: props.onSetAsLogo,
    onShare: props.onShare,
    onSquare: props.onSquare,
    onToggleFavorite: props.onToggleFavorite,
    onTranslate: props.onTranslate,
    onTrim: props.onTrim,
    onUpscale: props.onUpscale,
    onUseAsVideoReference:
      props.onUseAsVideoReference ??
      (canCreateStoryboard ? createStoryboardFromAsset : undefined),
    onUsePrompt: props.onUsePrompt ?? props.onReprompt,
  };
}

function pickLoadingStates(
  props: StudioQuickActionsProps,
  isCreatingStoryboard: boolean,
): Required<ILoadingStates> {
  return {
    isAddingTextOverlay: props.isAddingTextOverlay ?? false,
    isCloning: props.isCloning ?? false,
    isConverting: props.isConverting ?? false,
    isConvertingToVideo: props.isConvertingToVideo ?? false,
    isCreatingStoryboard,
    isDeleting: props.isDeleting ?? false,
    isDownloading: props.isDownloading ?? false,
    isExtending: props.isExtending ?? false,
    isGeneratingCaptions: props.isGeneratingCaptions ?? false,
    isLandscaping: props.isLandscaping ?? false,
    isMarkingArchived: props.isMarkingArchived ?? false,
    isMarkingRejected: props.isMarkingRejected ?? false,
    isMarkingValidated: props.isMarkingValidated ?? false,
    isMirroring: props.isMirroring ?? false,
    isPortraiting: props.isPortraiting ?? false,
    isPublishing: props.isPublishing ?? false,
    isResizing: props.isResizing ?? false,
    isRestoring: props.isRestoring ?? false,
    isReversing: props.isReversing ?? false,
    isSettingAsBanner: props.isSettingAsBanner ?? false,
    isSettingAsLogo: props.isSettingAsLogo ?? false,
    isSquaring: props.isSquaring ?? false,
    isTogglingFavorite: props.isTogglingFavorite ?? false,
    isTrimming: props.isTrimming ?? false,
    isUpscaling: props.isUpscaling ?? false,
    isUsingPrompt: props.isUsingPrompt ?? false,
  };
}

export default function IngredientQuickActions(
  props: StudioQuickActionsProps,
): React.ReactNode {
  const [actionsOpen, setActionsOpen] = useState(false);
  const asset = props.selectedIngredient;
  const canSave =
    asset &&
    Boolean(asset.cdnUrl || asset.ingredientUrl) &&
    CHARACTER_SAVE_CATEGORIES.has(asset.category) &&
    INGREDIENT_READY_STATUSES.includes(asset.status);

  if (!canSave) {
    return <IngredientQuickActionsContent {...props} />;
  }

  return (
    <SaveAsCharacter
      active={actionsOpen}
      assetId={asset.id}
      imageUrl={asset.cdnUrl || asset.ingredientUrl || ''}
    >
      {(characterAction, addActions) => (
        <IngredientQuickActionsContent
          {...props}
          characterActions={
            characterAction ? [characterAction, ...addActions] : addActions
          }
          onMenuOpenChange={setActionsOpen}
        />
      )}
    </SaveAsCharacter>
  );
}

function IngredientQuickActionsContent(
  props: StudioQuickActionsProps & {
    characterActions?: IQuickAction[];
    onMenuOpenChange?: (open: boolean) => void;
  },
): React.ReactNode {
  const {
    align = 'end',
    characterActions = [],
    isHeaderEmbedded = false,
    isMasonryCompact = false,
    onCopy,
    onDownload,
    onMenuOpenChange,
    onOpenFullSize,
    onRefresh,
    onReprompt,
    onScopeChange,
    selectedIngredient,
    size = ComponentSize.SM,
  } = props;

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isWatermarkedDownloading, setIsWatermarkedDownloading] =
    useState(false);
  const downloadInFlightRef = useRef(false);
  const { push } = useRouter();
  const { href } = useOrgUrl();
  const translate = useTranslations('ui.quickActions');
  const translateDownload = useTranslations('ui.watermarkDownload');
  const getIngredientsService = useAuthedService((token) =>
    IngredientsService.getInstance(token),
  );

  const canManage = useCanManageAsset(selectedIngredient);
  const storyboardEntry = useStoryboardEntry();
  const canCreateStoryboard = Boolean(
    selectedIngredient &&
      storyboardEntry.canCreateFromAsset(selectedIngredient),
  );
  const isVideo = isVideoIngredient(selectedIngredient);

  const handlers = pickActionHandlers(
    props,
    canManage,
    canCreateStoryboard,
    storyboardEntry.createFromAsset,
  );
  const loadingStates = pickLoadingStates(props, storyboardEntry.isCreating);

  const copy = useMemo(() => {
    const resizeTo = (format: IngredientFormat) =>
      translate('resizeTo', { format: translate(`resizeFormats.${format}`) });
    return {
      openInEditor: {
        label: translate('openInEditor'),
        tooltip: translate('openInEditorTooltip'),
      },
      remixThisVideo: {
        label: translate('remixThisVideo'),
        tooltip: translate('remixThisVideoTooltip'),
      },
      rename: translate('rename'),
      repostVariant: {
        label: translate('repostVariant'),
        tooltip: translate('repostVariantTooltip'),
      },
      restore: {
        label: translate('restore'),
        tooltip: translate('restoreTooltip'),
      },
      resize: {
        [IngredientFormat.LANDSCAPE]: resizeTo(IngredientFormat.LANDSCAPE),
        [IngredientFormat.PORTRAIT]: resizeTo(IngredientFormat.PORTRAIT),
        [IngredientFormat.SQUARE]: resizeTo(IngredientFormat.SQUARE),
      },
      translate: {
        label: translate('translate'),
        tooltip: translate('translateTooltip'),
      },
      addCaptions: {
        label: translate('addCaptions'),
        tooltip: translate('addCaptionsTooltip'),
      },
      multiply: {
        label: translate('multiply'),
        tooltip: translate('multiplyTooltip'),
      },
    };
  }, [translate]);

  const { actions, contextActions, menuActions, primaryActions } =
    useQuickActions({
      copy,
      handlers,
      hasPromptControl: Boolean(
        !isMasonryCompact && selectedIngredient?.promptText && onCopy,
      ),
      hasScopeControl: Boolean(!isMasonryCompact && onScopeChange),
      hasStatusControl: Boolean(!isMasonryCompact && onRefresh),
      isVideo,
      loadingStates,
      selectedIngredient,
    });

  const editingActions: IQuickAction[] =
    selectedIngredient?.category === IngredientCategory.IMAGE &&
    INGREDIENT_READY_STATUSES.includes(selectedIngredient.status)
      ? [
          {
            icon: <Pencil className="size-4" />,
            id: 'edit-image',
            label: translate('editImage'),
            onClick: () => {
              push(
                href(
                  `${APP_ROUTES.STUDIO.PLAYGROUND}?editImage=${encodeURIComponent(selectedIngredient.id)}`,
                ),
              );
            },
            tooltip: translate('editImageDescription'),
          },
          {
            icon: <Shapes className="size-4" />,
            id: 'create-element',
            label: translate('createElement'),
            onClick: () => {
              if (selectedIngredient.status !== IngredientStatus.VALIDATED) {
                NotificationsService.getInstance().error(
                  translate('createElementRefused'),
                );
                return;
              }
              push(
                href(
                  `${APP_ROUTES.LIBRARY.REFERENCES}?${ELEMENT_SOURCE_PARAM}=${encodeURIComponent(selectedIngredient.id)}`,
                ),
              );
            },
            tooltip: translate('createElementDescription'),
          },
        ]
      : [];

  const handleMenuOpenChange = useCallback(
    (open: boolean) => {
      setIsMenuOpen(open);
      onMenuOpenChange?.(open);
    },
    [onMenuOpenChange],
  );

  const handleActionClick = useCallback(
    async (action: IQuickAction) => {
      try {
        await action.onClick();
      } finally {
        handleMenuOpenChange(false);
      }
    },
    [handleMenuOpenChange],
  );

  const runDownload = useCallback(
    async (watermark: boolean) => {
      if (!selectedIngredient || !onDownload || downloadInFlightRef.current) {
        return;
      }
      downloadInFlightRef.current = true;
      if (watermark) {
        setIsWatermarkedDownloading(true);
      }
      try {
        if (watermark) {
          const service = await getIngredientsService();
          await service.downloadWatermarked(selectedIngredient.id);
        } else {
          await onDownload(selectedIngredient);
        }
      } catch (error) {
        const reason =
          watermark &&
          error instanceof Error &&
          error.name === WATERMARK_EXPORT_ERROR_NAME
            ? error.message
            : null;
        NotificationsService.getInstance().error(
          translateDownload('errorTitle'),
          {
            description:
              reason ??
              translateDownload(watermark ? 'watermarkError' : 'error'),
            duration: 10_000,
          },
        );
      } finally {
        downloadInFlightRef.current = false;
        setIsWatermarkedDownloading(false);
      }
    },
    [getIngredientsService, onDownload, selectedIngredient, translateDownload],
  );

  if (!selectedIngredient) {
    return null;
  }
  if (
    actions.length === 0 &&
    contextActions.length === 0 &&
    characterActions.length === 0 &&
    editingActions.length === 0 &&
    !(isMasonryCompact && onOpenFullSize)
  ) {
    return null;
  }

  const openFullSizeControl =
    isMasonryCompact && onOpenFullSize ? (
      <Button
        variant={ButtonVariant.UNSTYLED}
        withWrapper={false}
        className={cn(
          QUICK_ACTION_TRIGGER_CLASS,
          QUICK_ACTION_COMPACT_TRIGGER_CLASS,
        )}
        ariaLabel={translate('openFullSize')}
        tooltip={translate('openFullSize')}
        tooltipPosition="top"
        icon={<Maximize2 aria-hidden="true" className="size-4" />}
        onClick={() => onOpenFullSize(selectedIngredient)}
      />
    ) : null;

  const downloadAction = actions.find((action) => action.id === 'download');
  const hasWatermarkDownload = Boolean(
    WATERMARK_CATEGORIES.has(selectedIngredient.category) &&
      onDownload &&
      downloadAction,
  );
  const downloadMenuActions: IQuickAction[] =
    hasWatermarkDownload && downloadAction
      ? [
          {
            icon: <Download className="size-4" />,
            id: 'download',
            isDisabled: downloadAction.isDisabled || isWatermarkedDownloading,
            isLoading: downloadAction.isLoading,
            label: translateDownload('original'),
            onClick: () => runDownload(false),
            sectionLabel: downloadAction.sectionLabel,
            showInMenu: true,
          },
          {
            icon: <Download className="size-4" />,
            id: 'download-watermarked',
            isDisabled: downloadAction.isDisabled || downloadAction.isLoading,
            isLoading: isWatermarkedDownloading,
            label: translateDownload('branded'),
            onClick: () => runDownload(true),
            sectionLabel: downloadAction.sectionLabel,
            showInMenu: true,
          },
        ]
      : downloadAction
        ? [downloadAction]
        : [];

  const withoutDownload = (items: IQuickAction[]) =>
    items.filter((action) => action.id !== 'download');

  const overflowMenuActions = [
    ...editingActions,
    ...withoutDownload(isMasonryCompact ? actions : menuActions),
    ...downloadMenuActions,
    ...characterActions,
  ];

  const overflowMenu =
    overflowMenuActions.length > 0 ? (
      <QuickActionsMenu
        actions={overflowMenuActions}
        isMenuOpen={isMenuOpen}
        setIsMenuOpen={handleMenuOpenChange}
        size={size}
        onActionClick={handleActionClick}
        triggerClassName={
          isMasonryCompact ? QUICK_ACTION_COMPACT_TRIGGER_CLASS : undefined
        }
      />
    ) : null;

  const nonDownloadPrimary = withoutDownload(primaryActions);
  const secondaryPrimaryActions = nonDownloadPrimary.filter(
    (action) => action.id !== 'publish',
  );
  const publishPrimaryAction = nonDownloadPrimary.find(
    (action) => action.id === 'publish',
  );

  const renderActionButtons = (
    items: IQuickAction[],
    showPublishLabel: boolean,
  ) =>
    items.map((action) => (
      <QuickActionButton
        key={action.id}
        action={action}
        size={size}
        showLabel={showPublishLabel && action.id === 'publish'}
        onClick={handleActionClick}
      />
    ));

  const alignmentClass = align === 'start' ? 'justify-start' : 'justify-end';
  // Shell radius comes from FLOATING_PANEL_SURFACE (rounded-lg) — square buttons in a
  // pill shell was exactly the mismatch the quick-action sweep removed.
  const sharedShellClassName = cn(
    isMasonryCompact ? MEDIA_ACTION_GROUP : cn(FLOATING_PANEL_SURFACE, 'p-1'),
    'quick-actions-wrapper transition-colors duration-300 motion-reduce:transition-none',
  );

  // Inside a sidebar header the actions are part of the header, not a floating
  // pill: secondary icon controls first, then Publish as the trailing primary CTA.
  if (isHeaderEmbedded) {
    return (
      <div
        className="flex items-center gap-1"
        data-testid="header-embedded-actions"
      >
        {renderActionButtons(secondaryPrimaryActions, false)}
        {overflowMenu}
        {publishPrimaryAction
          ? renderActionButtons([publishPrimaryAction], true)
          : null}
      </div>
    );
  }

  // A masonry tile shows one control at rest: the overflow menu. Primary
  // actions are not deleted, they move into that menu so the media keeps the
  // whole tile.
  if (isMasonryCompact) {
    return (
      <div className={cn('flex items-center', alignmentClass)}>
        <div
          data-testid="masonry-compact-actions"
          className={cn(sharedShellClassName, 'flex items-center gap-0.5')}
        >
          {openFullSizeControl}
          {overflowMenu}
        </div>
      </div>
    );
  }

  const dropdownButtonClassName = cn(
    QUICK_ACTION_TRIGGER_CLASS,
    QUICK_ACTION_TRIGGER_SIZE_CLASS,
  );

  return (
    <div className={cn('flex flex-wrap items-center gap-2', alignmentClass)}>
      {contextActions.length > 0 && (
        <IngredientContextActions
          contextActions={contextActions}
          selectedIngredient={selectedIngredient}
          onCopy={handlers.onCopy}
          onReprompt={onReprompt}
          onRefresh={onRefresh}
          onScopeChange={onScopeChange}
          dropdownButtonClassName={dropdownButtonClassName}
          sharedShellClassName={sharedShellClassName}
        />
      )}

      <div
        data-testid="primary-actions-group"
        className={cn(sharedShellClassName, 'flex items-center gap-1')}
      >
        {renderActionButtons(secondaryPrimaryActions, false)}
        {overflowMenu}
        {publishPrimaryAction
          ? renderActionButtons([publishPrimaryAction], false)
          : null}
      </div>
    </div>
  );
}
