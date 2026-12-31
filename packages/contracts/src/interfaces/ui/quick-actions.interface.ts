import type { ReactNode } from 'react';
import type { IngredientFormat } from '../..';
import type { IIngredient } from '../index';

export interface IActionHandlers {
  onToggleFavorite?: (ingredient: IIngredient) => void;
  onPublish?: (ingredient: IIngredient, platform: string) => void;
  onUpscale?: (ingredient: IIngredient) => void;
  onExtend?: (ingredient: IIngredient) => void;
  onDelete?: (ingredient: IIngredient) => void;
  onRestore?: (ingredient: IIngredient) => void;
  onClone?: (ingredient: IIngredient) => void;
  onReverse?: (ingredient: IIngredient) => void;
  onMirror?: (ingredient: IIngredient) => void;
  onRepostVariant?: (ingredient: IIngredient) => void;
  onTranslate?: (ingredient: IIngredient) => void;
  onAddCaptions?: (ingredient: IIngredient) => void;
  onMultiply?: (ingredient: IIngredient) => void;
  onTrim?: (ingredient: IIngredient) => void;
  onPortrait?: (ingredient: IIngredient) => void;
  onSquare?: (ingredient: IIngredient) => void;
  onLandscape?: (ingredient: IIngredient) => void;
  onConvertToGif?: (ingredient: IIngredient) => void;
  onConvertToVideo?: (ingredient: IIngredient) => void;
  onUseAsVideoReference?: (ingredient: IIngredient) => void;
  onCreateVariation?: (ingredient: IIngredient) => void;
  onDownload?: (ingredient: IIngredient) => unknown;
  onGenerateCaptions?: (ingredient: IIngredient) => void;
  onAddTextOverlay?: (ingredient: IIngredient) => void;
  onUsePrompt?: (ingredient: IIngredient) => void;
  onShare?: (ingredient: IIngredient) => void;
  onMarkValidated?: (ingredient: IIngredient) => void;
  onMarkArchived?: (ingredient: IIngredient) => void;
  onMarkRejected?: (ingredient: IIngredient) => void;
  onRename?: (ingredient: IIngredient) => void;
  onCopy?: (ingredient: IIngredient) => void;
  onSeeDetails?: (ingredient: IIngredient) => void;
  onSetAsLogo?: (ingredient: IIngredient) => void;
  onSetAsBanner?: (ingredient: IIngredient) => void;
  onRemixVideo?: (ingredient: IIngredient) => void | Promise<void>;
  onOpenInEditor?: (ingredient: IIngredient) => void;
  onResize?: (ingredient: IIngredient, format: IngredientFormat) => void;
}

/** Translated copy for quick actions whose labels are resolved by the host. */
export interface IQuickActionCopy {
  openInEditor: { label: string; tooltip: string };
  remixThisVideo?: { label: string; tooltip: string };
  repostVariant?: { label: string; tooltip: string };
  translate?: { label: string; tooltip: string };
  addCaptions?: { label: string; tooltip: string };
  multiply?: { label: string; tooltip: string };
  rename: string;
  restore?: { label: string; tooltip: string };
  resize: Record<IngredientFormat, string>;
}

export type TooltipPositionType = 'top' | 'bottom' | 'left' | 'right';
export type QuickActionVariant = 'primary' | 'ghost' | 'error';

export interface IQuickAction {
  id: string;
  label: ReactNode;
  icon?: ReactNode;
  onClick: () => void | Promise<void>;
  isLoading?: boolean;
  isDisabled?: boolean;
  tooltip?: string;
  tooltipPosition?: TooltipPositionType;
  variant?: QuickActionVariant;
  showInMenu?: boolean;
  sectionLabel?: string;
}

export interface ILoadingStates {
  isCreatingStoryboard?: boolean;
  isPublishing?: boolean;
  isUpscaling?: boolean;
  isExtending?: boolean;
  isDeleting?: boolean;
  isRestoring?: boolean;
  isCloning?: boolean;
  isReversing?: boolean;
  isMirroring?: boolean;
  isTrimming?: boolean;
  isPortraiting?: boolean;
  isSquaring?: boolean;
  isLandscaping?: boolean;
  isConverting?: boolean;
  isConvertingToVideo?: boolean;
  isDownloading?: boolean;
  isTogglingFavorite?: boolean;
  isGeneratingCaptions?: boolean;
  isAddingTextOverlay?: boolean;
  isUsingPrompt?: boolean;
  isMarkingValidated?: boolean;
  isMarkingArchived?: boolean;
  isMarkingRejected?: boolean;
  isSettingAsLogo?: boolean;
  isSettingAsBanner?: boolean;
  isResizing?: boolean;
}
