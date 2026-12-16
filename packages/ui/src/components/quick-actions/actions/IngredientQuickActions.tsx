'use client';

import {
  ComponentSize,
  INGREDIENT_READY_STATUSES,
  IngredientCategory,
  IngredientFormat,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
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
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import type { StudioQuickActionsProps } from '@genfeedai/props/studio/studio.props';
import { useStoryboardEntry } from '@hooks/ui/use-storyboard-entry/use-storyboard-entry';
import SaveAsCharacter from '@ui/characters/SaveAsCharacter';
import QuickActionButton from '@ui/quick-actions/button/QuickActionButton';
import { useQuickActions } from '@ui/quick-actions/hooks/use-quick-actions/use-quick-actions';
import QuickActionsMenu from '@ui/quick-actions/menu/QuickActionsMenu';
import {
  QUICK_ACTION_COMPACT_TRIGGER_CLASS,
  QUICK_ACTION_TRIGGER_CLASS,
  QUICK_ACTION_TRIGGER_SIZE_CLASS,
} from '@ui/quick-actions/quick-actions.constants';
import { MEDIA_ACTION_GROUP } from '@ui/styles/media-actions';
import { Pencil } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import IngredientContextActions from './IngredientContextActions';
import IngredientDownloadButton from './IngredientDownloadButton';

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
  canCreateStoryboard: boolean,
  createStoryboardFromAsset: IActionHandlers['onRemixVideo'],
): Exhaustive<IActionHandlers> {
  return {
    onAddTextOverlay: props.onAddTextOverlay,
    onClone: props.onClone,
    onConvertToGif: props.onConvertToGif,
    onConvertToVideo: props.onConvertToVideo,
    onCopy: props.onCopy,
    onCreateVariation: props.onCreateVariation,
    onDelete: props.onDelete,
    onDownload: props.onDownload,
    onExtend: props.onExtend,
    onGenerateCaptions: props.onGenerateCaptions,
    onLandscape: props.onLandscape,
    onMarkArchived: props.onMarkArchived,
    onMarkRejected: props.onMarkRejected,
    onMarkValidated: props.onMarkValidated,
    onMirror: props.onMirror,
    onOpenInEditor: props.onOpenInEditor,
    onPortrait: props.onPortrait,
    onPublish: props.onPublish,
    onRemixVideo: canCreateStoryboard ? createStoryboardFromAsset : undefined,
    onRename: props.onRename,
    onRepostVariant: props.onRepostVariant,
    onResize: props.onResize,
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
    onRefresh,
    onReprompt,
    onScopeChange,
    selectedIngredient,
    size = ComponentSize.SM,
  } = props;

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const { push } = useRouter();
  const { href } = useOrgUrl();
  const translate = useTranslations('ui.quickActions');

  const storyboardEntry = useStoryboardEntry();
  const canCreateStoryboard = Boolean(
    selectedIngredient &&
      storyboardEntry.canCreateFromAsset(selectedIngredient),
  );
  const isVideo = isVideoIngredient(selectedIngredient);

  const handlers = pickActionHandlers(
    props,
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
      resize: {
        [IngredientFormat.LANDSCAPE]: resizeTo(IngredientFormat.LANDSCAPE),
        [IngredientFormat.PORTRAIT]: resizeTo(IngredientFormat.PORTRAIT),
        [IngredientFormat.SQUARE]: resizeTo(IngredientFormat.SQUARE),
      },
      translate: {
        label: translate('translate'),
        tooltip: translate('translateTooltip'),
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

  if (!selectedIngredient) {
    return null;
  }
  if (
    actions.length === 0 &&
    contextActions.length === 0 &&
    characterActions.length === 0 &&
    editingActions.length === 0
  ) {
    return null;
  }

  const downloadAction = actions.find((action) => action.id === 'download');
  const downloadControl =
    WATERMARK_CATEGORIES.has(selectedIngredient.category) &&
    onDownload &&
    downloadAction ? (
      <IngredientDownloadButton
        ingredientId={selectedIngredient.id}
        disabled={downloadAction.isDisabled || downloadAction.isLoading}
        onDownloadOriginal={() => onDownload(selectedIngredient)}
        isCompact={isMasonryCompact}
      />
    ) : null;

  const visibleActions = (items: IQuickAction[]) =>
    downloadControl
      ? items.filter((action) => action.id !== 'download')
      : items;

  const overflowMenuActions = visibleActions([
    ...editingActions,
    ...(isMasonryCompact ? actions : menuActions),
    ...characterActions,
  ]);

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

  const renderPrimaryButtons = (showPublishLabel: boolean) =>
    visibleActions(primaryActions).map((action) => (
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
  // pill: one flat row with Publish as the labelled primary action.
  if (isHeaderEmbedded) {
    return (
      <div
        className="flex items-center gap-1"
        data-testid="header-embedded-actions"
      >
        {downloadControl}
        {renderPrimaryButtons(true)}
        {overflowMenu}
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
          {downloadControl}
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
        {downloadControl}
        {renderPrimaryButtons(false)}
        {overflowMenu}
      </div>
    </div>
  );
}
