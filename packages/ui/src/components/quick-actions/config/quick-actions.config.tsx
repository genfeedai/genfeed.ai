import {
  INGREDIENT_READY_STATUSES,
  IngredientCategory,
  IngredientFormat,
  IngredientStatus,
} from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type {
  IActionHandlers,
  ILoadingStates,
  IQuickAction,
  IQuickActionCopy,
} from '@genfeedai/contracts/interfaces/ui/quick-actions.interface';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { isStoryboardEntryAsset } from '@hooks/ui/use-storyboard-entry/storyboard-entry-eligibility';
import {
  Archive,
  ArchiveRestore,
  ArrowLeftRight,
  Captions,
  CircleCheck,
  Clapperboard,
  Clipboard,
  Copy,
  CopyPlus,
  Download,
  ExternalLink,
  Film,
  Languages,
  LayoutGrid,
  type LucideIcon,
  Maximize2,
  MessageSquareText,
  Pencil,
  RectangleHorizontal,
  RectangleVertical,
  RefreshCw,
  Repeat2,
  Scaling,
  Scissors,
  Share2,
  Square,
  Star,
  Terminal,
  TextCursorInput,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';

const ICON_CLASS = 'size-4';

export type QuickActionSection =
  | 'Branding'
  | 'Danger'
  | 'Library'
  | 'Review'
  | 'Transform';

export const QUICK_ACTION_SECTION_ORDER: readonly QuickActionSection[] = [
  'Transform',
  'Branding',
  'Review',
  'Library',
  'Danger',
];

export const ACTION_SECTION_BY_ID: Partial<Record<string, QuickActionSection>> =
  {
    captions: 'Transform',
    clone: 'Transform',
    'convert-to-video': 'Transform',
    'copy-prompt': 'Library',
    delete: 'Danger',
    download: 'Library',
    extend: 'Transform',
    favorite: 'Library',
    gif: 'Transform',
    landscape: 'Transform',
    'mark-archived': 'Review',
    'mark-rejected': 'Review',
    'mark-validated': 'Review',
    mirror: 'Transform',
    'add-captions': 'Transform',
    multiply: 'Transform',
    'open-in-editor': 'Library',
    portrait: 'Transform',
    publish: 'Library',
    remix: 'Transform',
    'remix-video': 'Transform',
    'repost-variant': 'Transform',
    translate: 'Transform',
    'resize-landscape': 'Transform',
    'resize-portrait': 'Transform',
    'resize-square': 'Transform',
    restore: 'Library',
    reverse: 'Transform',
    'set-as-banner': 'Branding',
    'set-as-logo': 'Branding',
    share: 'Library',
    square: 'Transform',
    'text-overlay': 'Transform',
    trim: 'Transform',
    upscale: 'Transform',
    'use-as-video-reference': 'Library',
    'use-prompt': 'Library',
  };

const RESIZE_FORMATS: readonly IngredientFormat[] = [
  IngredientFormat.PORTRAIT,
  IngredientFormat.SQUARE,
  IngredientFormat.LANDSCAPE,
];

interface StandardActionConfig {
  id: string;
  icon: ReactNode;
  label: string;
  tooltip?: string;
  variant?: IQuickAction['variant'];
}

function createStandardAction(
  ingredient: IIngredient,
  handler: ((ingredient: IIngredient) => unknown) | undefined,
  config: StandardActionConfig,
  isLoading?: boolean,
): IQuickAction | null {
  if (!handler) {
    return null;
  }

  return {
    icon: config.icon,
    id: config.id,
    isLoading,
    label: config.label,
    onClick: () => {
      void handler(ingredient);
    },
    showInMenu: true,
    tooltip: config.tooltip ?? config.label,
    tooltipPosition: 'top',
    variant: config.variant,
  };
}

function renderIcon(Icon: LucideIcon, className?: string): ReactNode {
  return <Icon className={cn(ICON_CLASS, className)} />;
}

export const createPublishAction = (
  ingredient: IIngredient,
  handler?: IActionHandlers['onPublish'],
  isLoading?: boolean,
): IQuickAction | null => {
  if (!handler) {
    return null;
  }

  return {
    icon: renderIcon(Upload),
    id: 'publish',
    isLoading,
    label: 'Publish',
    onClick: () => handler(ingredient, 'auto'),
    showInMenu: true,
    tooltip: 'Publish',
    tooltipPosition: 'top',
    variant: 'primary',
  };
};

export const createDownloadAction = (
  ingredient: IIngredient,
  handler?: IActionHandlers['onDownload'],
  isLoading?: boolean,
): IQuickAction | null =>
  createStandardAction(
    ingredient,
    handler,
    { icon: renderIcon(Download), id: 'download', label: 'Download' },
    isLoading,
  );

export const createSeeDetailsAction = (
  ingredient: IIngredient,
  handler?: IActionHandlers['onSeeDetails'],
): IQuickAction | null =>
  createStandardAction(ingredient, handler, {
    icon: renderIcon(ExternalLink),
    id: 'see-details',
    label: 'See Details',
    tooltip: 'View full details',
  });

export const createFavoriteAction = (
  ingredient: IIngredient,
  handler?: IActionHandlers['onToggleFavorite'],
  isLoading?: boolean,
): IQuickAction | null =>
  createStandardAction(
    ingredient,
    handler,
    {
      icon: renderIcon(Star, ingredient.isFavorite ? 'fill-foreground' : ''),
      id: 'favorite',
      label: 'Favorite',
      tooltip: ingredient.isFavorite
        ? 'Remove from favorites'
        : 'Add to favorites',
      variant: 'ghost',
    },
    isLoading,
  );

export const createOpenInEditorAction = (
  ingredient: IIngredient,
  handler: IActionHandlers['onOpenInEditor'] | undefined,
  copy: { label: string; tooltip: string },
): IQuickAction | null =>
  createStandardAction(ingredient, handler, {
    icon: renderIcon(Clapperboard),
    id: 'open-in-editor',
    label: copy.label,
    tooltip: copy.tooltip,
  });

export const createRemixVideoAction = (
  ingredient: IIngredient,
  handler: IActionHandlers['onRemixVideo'],
  copy: { label: string; tooltip: string },
  isLoading?: boolean,
): IQuickAction | null =>
  isStoryboardEntryAsset(ingredient)
    ? createStandardAction(
        ingredient,
        handler,
        {
          icon: renderIcon(Clapperboard),
          id: 'remix-video',
          label: copy.label,
          tooltip: copy.tooltip,
        },
        isLoading,
      )
    : null;

/**
 * Rescales to the target format's dimensions. Distinct from the Reframe
 * actions, which re-compose the shot with an AI model.
 */
export const createResizeAction = (
  ingredient: IIngredient,
  format: IngredientFormat,
  label: string,
  handler?: IActionHandlers['onResize'],
  isLoading?: boolean,
): IQuickAction | null => {
  if (!handler) {
    return null;
  }

  return {
    icon: renderIcon(Scaling),
    id: `resize-${format}`,
    isLoading,
    label,
    onClick: () => handler(ingredient, format),
    showInMenu: true,
    tooltip: label,
    tooltipPosition: 'top',
  };
};

export const createVariationAction = (
  ingredient: IIngredient,
  handler?: IActionHandlers['onCreateVariation'],
  isLoading?: boolean,
): IQuickAction | null =>
  createStandardAction(
    ingredient,
    handler,
    {
      icon: renderIcon(LayoutGrid),
      id: 'remix',
      label: 'Remix',
      tooltip: 'Remix this image',
    },
    isLoading,
  );

export const createCopyPromptAction = (
  ingredient: IIngredient,
  handler?: IActionHandlers['onCopy'],
): IQuickAction | null =>
  ingredient.promptText
    ? createStandardAction(ingredient, handler, {
        icon: renderIcon(Clipboard),
        id: 'copy-prompt',
        label: 'Copy Prompt',
      })
    : null;

export const createMarkValidatedAction = (
  ingredient: IIngredient,
  handler?: IActionHandlers['onMarkValidated'],
  isLoading?: boolean,
): IQuickAction | null => {
  if (!handler) {
    return null;
  }

  const isValidated = ingredient.status === IngredientStatus.VALIDATED;
  return {
    icon: renderIcon(CircleCheck, isValidated ? 'text-success' : ''),
    id: 'mark-validated',
    isDisabled: isValidated,
    isLoading,
    label: isValidated ? 'Validated' : 'Validate',
    onClick: () => handler(ingredient),
    showInMenu: true,
    tooltip: isValidated ? 'Already validated' : 'Valid',
    tooltipPosition: 'top',
    variant: isValidated ? 'primary' : undefined,
  };
};

export const createMarkRejectedAction = (
  ingredient: IIngredient,
  handler?: IActionHandlers['onMarkRejected'],
  isLoading?: boolean,
): IQuickAction | null => {
  if (!handler) {
    return null;
  }

  const isRejected = ingredient.status === IngredientStatus.REJECTED;
  return {
    icon: renderIcon(X, isRejected ? 'text-destructive' : ''),
    id: 'mark-rejected',
    isDisabled: isRejected,
    isLoading,
    label: isRejected ? 'Rejected' : 'Reject',
    onClick: () => handler(ingredient),
    showInMenu: true,
    tooltip: isRejected ? 'Already rejected' : 'Reject',
    tooltipPosition: 'top',
    variant: isRejected ? 'error' : undefined,
  };
};

export const createMarkArchivedAction = (
  ingredient: IIngredient,
  handler?: IActionHandlers['onMarkArchived'],
  isLoading?: boolean,
): IQuickAction | null => {
  if (!handler) {
    return null;
  }

  const isArchived = ingredient.status === IngredientStatus.ARCHIVED;
  return {
    icon: renderIcon(Archive),
    id: 'mark-archived',
    isDisabled: isArchived,
    isLoading,
    label: isArchived ? 'Archived' : 'Archive',
    onClick: () => handler(ingredient),
    showInMenu: true,
    tooltip: isArchived ? 'Already archived' : 'Archive',
    tooltipPosition: 'top',
  };
};

export const createDeleteAction = (
  ingredient: IIngredient,
  handler?: IActionHandlers['onDelete'],
  isLoading?: boolean,
): IQuickAction | null =>
  createStandardAction(
    ingredient,
    handler,
    {
      icon: renderIcon(Trash2),
      id: 'delete',
      label: 'Delete',
      tooltip: 'Move this ingredient to Trash',
      variant: 'error',
    },
    isLoading,
  );

const PLACEHOLDER_ICONS: Record<string, LucideIcon> = {
  download: Download,
  open: ExternalLink,
  publish: Upload,
};

export function createDisabledPlaceholderAction(
  id: string,
  label: string,
  reason: string,
  action?: IQuickAction | null,
): IQuickAction {
  const Icon = PLACEHOLDER_ICONS[id];

  return {
    ...(action ?? {}),
    icon: action?.icon ?? (Icon ? renderIcon(Icon) : undefined),
    id,
    isDisabled: true,
    label: action?.label ?? label,
    onClick: () => undefined,
    showInMenu: true,
    tooltip: reason,
    tooltipPosition: action?.tooltipPosition ?? 'top',
  };
}

const REFRAME_FORMAT_SPECS: ReadonlyArray<{
  format: IngredientFormat;
  id: string;
  icon: LucideIcon;
  label: string;
  tooltip: string;
  handlerKey: 'onPortrait' | 'onSquare' | 'onLandscape';
  loadingKey: 'isPortraiting' | 'isSquaring' | 'isLandscaping';
}> = [
  {
    format: IngredientFormat.PORTRAIT,
    handlerKey: 'onPortrait',
    icon: RectangleVertical,
    id: 'portrait',
    label: 'Reframe to Portrait',
    loadingKey: 'isPortraiting',
    tooltip: 'Portrait',
  },
  {
    format: IngredientFormat.SQUARE,
    handlerKey: 'onSquare',
    icon: Square,
    id: 'square',
    label: 'Reframe to Square',
    loadingKey: 'isSquaring',
    tooltip: 'Square',
  },
  {
    format: IngredientFormat.LANDSCAPE,
    handlerKey: 'onLandscape',
    icon: RectangleHorizontal,
    id: 'landscape',
    label: 'Reframe to Landscape',
    loadingKey: 'isLandscaping',
    tooltip: 'Landscape',
  },
];

export interface BuildQuickActionsParams {
  ingredient: IIngredient;
  handlers: IActionHandlers;
  loadingStates: ILoadingStates;
  isVideo: boolean;
  copy?: IQuickActionCopy;
}

export function buildGeneratedQuickActions({
  ingredient,
  handlers,
  loadingStates,
  isVideo,
  copy,
}: BuildQuickActionsParams): IQuickAction[] {
  const isGif = ingredient.category === IngredientCategory.GIF;
  const canExtend =
    ingredient.status === IngredientStatus.GENERATED ||
    ingredient.status === IngredientStatus.VALIDATED;

  const actions: Array<IQuickAction | null> = [
    createCopyPromptAction(ingredient, handlers.onCopy),
    ingredient.promptText
      ? createStandardAction(
          ingredient,
          handlers.onUsePrompt,
          {
            icon: renderIcon(Terminal),
            id: 'use-prompt',
            label: 'Use Prompt',
            tooltip: 'Open in Studio with this prompt',
          },
          loadingStates.isUsingPrompt,
        )
      : null,
    createStandardAction(ingredient, handlers.onShare, {
      icon: renderIcon(Share2),
      id: 'share',
      label: 'Share',
    }),
    createFavoriteAction(
      ingredient,
      handlers.onToggleFavorite,
      loadingStates.isTogglingFavorite,
    ),
    createMarkValidatedAction(
      ingredient,
      handlers.onMarkValidated,
      loadingStates.isMarkingValidated,
    ),
    createMarkRejectedAction(
      ingredient,
      handlers.onMarkRejected,
      loadingStates.isMarkingRejected,
    ),
    createMarkArchivedAction(
      ingredient,
      handlers.onMarkArchived,
      loadingStates.isMarkingArchived,
    ),
  ];

  if (isVideo) {
    actions.push(
      copy?.remixThisVideo
        ? createRemixVideoAction(
            ingredient,
            handlers.onRemixVideo,
            copy.remixThisVideo,
            loadingStates.isCreatingStoryboard,
          )
        : null,
      canExtend
        ? createStandardAction(
            ingredient,
            handlers.onExtend,
            {
              icon: renderIcon(Film),
              id: 'extend',
              label: 'Extend',
              tooltip: 'Extend from last frame',
            },
            loadingStates.isExtending,
          )
        : null,
      createStandardAction(
        ingredient,
        handlers.onGenerateCaptions,
        {
          icon: renderIcon(MessageSquareText),
          id: 'captions',
          label: 'Add Captions',
        },
        loadingStates.isGeneratingCaptions,
      ),
      createStandardAction(
        ingredient,
        handlers.onAddTextOverlay,
        {
          icon: renderIcon(Pencil),
          id: 'text-overlay',
          label: 'Add Text Overlay',
        },
        loadingStates.isAddingTextOverlay,
      ),
      createStandardAction(
        ingredient,
        handlers.onTrim,
        {
          icon: renderIcon(Scissors),
          id: 'trim',
          label: 'Trim Video',
          tooltip: 'Trim',
        },
        loadingStates.isTrimming,
      ),
      createStandardAction(
        ingredient,
        handlers.onConvertToGif,
        {
          icon: renderIcon(Film),
          id: 'gif',
          label: 'Transform to GIF',
          tooltip: 'GIF',
        },
        loadingStates.isConverting,
      ),
      copy
        ? createOpenInEditorAction(
            ingredient,
            handlers.onOpenInEditor,
            copy.openInEditor,
          )
        : null,
      ...(copy
        ? RESIZE_FORMATS.filter(
            (format) => format !== ingredient.ingredientFormat,
          ).map((format) =>
            createResizeAction(
              ingredient,
              format,
              copy.resize[format],
              handlers.onResize,
              loadingStates.isResizing,
            ),
          )
        : []),
    );
  } else {
    actions.push(
      createStandardAction(
        ingredient,
        handlers.onConvertToVideo,
        {
          icon: renderIcon(Video),
          id: 'convert-to-video',
          label: 'Convert to Video',
        },
        loadingStates.isConvertingToVideo,
      ),
      createVariationAction(ingredient, handlers.onCreateVariation),
      createStandardAction(
        ingredient,
        handlers.onUseAsVideoReference,
        {
          icon: renderIcon(Clapperboard),
          id: 'use-as-video-reference',
          label: 'Add to Storyboard',
        },
        loadingStates.isCreatingStoryboard,
      ),
      !isGif
        ? createStandardAction(
            ingredient,
            handlers.onSetAsLogo,
            {
              icon: renderIcon(RectangleHorizontal),
              id: 'set-as-logo',
              label: 'Set as Logo',
              tooltip: 'Set as Account Logo',
            },
            loadingStates.isSettingAsLogo,
          )
        : null,
      !isGif
        ? createStandardAction(
            ingredient,
            handlers.onSetAsBanner,
            {
              icon: renderIcon(RectangleHorizontal),
              id: 'set-as-banner',
              label: 'Set as Banner',
              tooltip: 'Set as Account Banner',
            },
            loadingStates.isSettingAsBanner,
          )
        : null,
    );
  }

  for (const spec of REFRAME_FORMAT_SPECS) {
    if (ingredient.ingredientFormat !== spec.format) {
      actions.push(
        createStandardAction(
          ingredient,
          handlers[spec.handlerKey],
          {
            icon: renderIcon(spec.icon),
            id: spec.id,
            label: spec.label,
            tooltip: spec.tooltip,
          },
          loadingStates[spec.loadingKey],
        ),
      );
    }
  }

  actions.push(
    copy
      ? createStandardAction(ingredient, handlers.onRename, {
          icon: renderIcon(TextCursorInput),
          id: 'rename',
          label: copy.rename,
        })
      : null,
    !isGif
      ? createStandardAction(
          ingredient,
          handlers.onUpscale,
          { icon: renderIcon(Maximize2), id: 'upscale', label: 'Upscale' },
          loadingStates.isUpscaling,
        )
      : null,
    !isGif
      ? createStandardAction(
          ingredient,
          handlers.onClone,
          {
            icon: renderIcon(Copy),
            id: 'clone',
            label: 'Clone',
            tooltip: 'Duplicate',
          },
          loadingStates.isCloning,
        )
      : null,
    isVideo && copy?.repostVariant
      ? createStandardAction(ingredient, handlers.onRepostVariant, {
          icon: renderIcon(Repeat2),
          id: 'repost-variant',
          label: copy.repostVariant.label,
          tooltip: copy.repostVariant.tooltip,
        })
      : null,
    isVideo &&
      copy?.translate &&
      INGREDIENT_READY_STATUSES.includes(ingredient.status)
      ? createStandardAction(ingredient, handlers.onTranslate, {
          icon: renderIcon(Languages),
          id: 'translate',
          label: copy.translate.label,
          tooltip: copy.translate.tooltip,
        })
      : null,
    isVideo &&
      copy?.addCaptions &&
      INGREDIENT_READY_STATUSES.includes(ingredient.status)
      ? createStandardAction(ingredient, handlers.onAddCaptions, {
          icon: renderIcon(Captions),
          id: 'add-captions',
          label: copy.addCaptions.label,
          tooltip: copy.addCaptions.tooltip,
        })
      : null,
    isVideo &&
      copy?.multiply &&
      INGREDIENT_READY_STATUSES.includes(ingredient.status)
      ? createStandardAction(ingredient, handlers.onMultiply, {
          icon: renderIcon(CopyPlus),
          id: 'multiply',
          label: copy.multiply.label,
          tooltip: copy.multiply.tooltip,
        })
      : null,
    isVideo
      ? createStandardAction(
          ingredient,
          handlers.onMirror,
          {
            icon: renderIcon(ArrowLeftRight),
            id: 'mirror',
            label: 'Mirror Flip',
            tooltip: 'Mirror',
          },
          loadingStates.isMirroring,
        )
      : null,
    isVideo
      ? createStandardAction(
          ingredient,
          handlers.onReverse,
          {
            icon: renderIcon(RefreshCw),
            id: 'reverse',
            label: 'Reverse Video',
            tooltip: 'Reverse',
          },
          loadingStates.isReversing,
        )
      : null,
    ingredient.isDeleted && copy?.restore
      ? createStandardAction(
          ingredient,
          handlers.onRestore,
          {
            icon: renderIcon(ArchiveRestore),
            id: 'restore',
            label: copy.restore.label,
            tooltip: copy.restore.tooltip,
          },
          loadingStates.isRestoring,
        )
      : createDeleteAction(
          ingredient,
          handlers.onDelete,
          loadingStates.isDeleting,
        ),
  );

  return actions.filter((action): action is IQuickAction => action != null);
}
