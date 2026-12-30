import type { AssetScope, IngredientFormat } from '@genfeedai/contracts';
import type {
  IImage,
  IIngredient,
  ITag,
  IVideo,
} from '@genfeedai/contracts/interfaces';
import type { ReactNode } from 'react';

export type IngredientContinuationOperation =
  | 'edit'
  | 'variation'
  | 'animate'
  | 'upscale'
  | 'extend'
  | 'editor';

export interface IngredientActionAvailability {
  isAvailable: boolean;
  reason?:
    | 'sourceUnavailable'
    | 'modelUnavailable'
    | 'priceUnavailable'
    | 'catalogLoading'
    | 'pending';
}

export interface MasonryTransformActions {
  getAvailability: (
    ingredient: IIngredient,
    operation: IngredientContinuationOperation,
  ) => IngredientActionAvailability;
  isExtending: boolean;
  isUpscaling: boolean;
  upscalingSourceId?: string;
  extendingSourceId?: string;
  onExtend: (ingredient: IIngredient) => void | Promise<void>;
  onUpscale: (ingredient: IIngredient) => void | Promise<void>;
}

/**
 * Base masonry props shared between image and video components
 */
interface BaseMasonryProps<T extends IIngredient = IIngredient> {
  /** Surface-specific asset name, separate from the provider prompt. */
  accessibleLabel?: string;
  isSelected?: boolean;
  isScrollFocused?: boolean;
  isActionsEnabled?: boolean;
  transformActions?: MasonryTransformActions;
  isSquare?: boolean;
  isFormatCompatible?: boolean;
  isPublicGallery?: boolean;
  /** Hide brand logo on profile pages where we're already on the brand page */
  isPublicProfile?: boolean;
  isDragEnabled?: boolean;
  availableTags?: ITag[];
  isLoadingTags?: boolean;
  /** True if cursor is inside masonry grid. Used by items to react to container-level mouse leave */
  isContainerHovered?: boolean;
  onHoverChange?: (isHovered: boolean) => void;
  onClickIngredient?: (ingredient: T) => void;
  /** Toggle this asset in the surrounding surface's selection set. */
  onToggleSelection?: (ingredient: T) => void;
  onVoteIngredient?: (ingredient: T) => void;
  onDeleteIngredient?: (ingredient: T) => void;
  onPublishIngredient?: (ingredient: T) => void;
  onToggleFavorite?: (ingredient: T) => void;
  onCopyPrompt?: (ingredient: T) => void;
  onReprompt?: (ingredient: T) => void;
  onEditIngredient?: (ingredient: T) => void;
  onShareIngredient?: (ingredient: T) => void;
  onSeeDetails?: (ingredient: T) => void;
  /** Opens the asset in the full-size preview lightbox directly from the tile. */
  onOpenFullSize?: (ingredient: T) => void;
  /** Put this asset's title into edit mode (the inspector owns the field). */
  onRename?: (ingredient: T) => void;
  onConvertToVideo?: (ingredient: T) => void;
  onUseAsVideoReference?: (ingredient: T) => void;
  onCreateVariation?: (ingredient: T) => void;
  onReverse?: (ingredient: T) => void;
  onMirror?: (ingredient: T) => void;
  onUpdateParent?: (ingredient: T, parentId: string | null) => void;
  onImageLoad?: () => void;
  /** Notify a parent surface so it can replace the tile with its own fallback. */
  onMediaError?: () => void;
  /**
   * Bumped by a surface after a successful preview retry elsewhere; a new
   * value reauthorizes the tile's delivery grant instead of reusing the one
   * that failed. Media reads only, never a generation.
   */
  previewRetryRevision?: number;
  onMarkRejected?: (ingredient: T) => void;
  onMarkValidated?: (ingredient: T) => void;
  onMarkArchived?: (ingredient: T) => void;
  onScopeChange?: (scope: AssetScope, updatedItem?: T) => void;
  onRefresh?: () => void;
}

export interface MasonryImageProps extends BaseMasonryProps<IImage> {
  image: IImage;
}

export interface MasonryVideoProps extends BaseMasonryProps<IVideo> {
  video: IVideo;
  isPortraiting?: boolean;
  isGeneratingCaptions?: boolean;
  isMirroring?: boolean;
  isReversing?: boolean;
  onMergeIngredient?: (ingredient: IVideo) => void;
  onMarkArchived?: (ingredient: IVideo) => void | Promise<void>;
  onPortraitVideo?: (ingredient: IVideo) => void;
  onGenerateCaptions?: (ingredient: IVideo) => void;
  /** Opt-in: hand the video to the Studio editor timeline. */
  onOpenInEditor?: (ingredient: IVideo) => void;
  /** Opt-in: rescale the video to another format's dimensions (no AI reframe). */
  onResize?: (ingredient: IVideo, format: IngredientFormat) => void;
}

interface MasonryBaseProps {
  className?: string;
  minColumnWidth?: number;
  maxColumns?: number;
  gap?: number;
  /** Expose the grid as a list of items, for a page that reads as a list. */
  isList?: boolean;
}

export interface MasonryChildrenProps extends MasonryBaseProps {
  children: ReactNode;
  items?: never;
  getItemKey?: never;
  renderItem?: never;
  getItemAspectRatio?: never;
  getItemSpan?: never;
  evenEndMinItems?: never;
  overscanPx?: never;
  pinnedKeys?: never;
  virtualizeThreshold?: never;
}

export interface VirtualizedMasonryProps<T = unknown> extends MasonryBaseProps {
  children?: never;
  items: readonly T[];
  getItemKey: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => ReactNode;
  getItemAspectRatio?: (
    item: T,
    index: number,
  ) => number | string | null | undefined;
  /** Columns an item takes: two for a landscape video, one otherwise. */
  getItemSpan?: (item: T, index: number) => number;
  /**
   * For a short, fixed set: every column ends on one line. Shows at least this
   * many items, and the ones after that only where they close a hole. Items may
   * change place, and the last tile of a column gets a height of its own, so
   * `renderItem` must fill its tile (`h-full`).
   */
  evenEndMinItems?: number;
  overscanPx?: number;
  pinnedKeys?: ReadonlySet<string>;
  virtualizeThreshold?: number;
}

export type MasonryProps<T = unknown> =
  | MasonryChildrenProps
  | VirtualizedMasonryProps<T>;
