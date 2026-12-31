import type {
  AssetScope,
  IngredientFormat,
  IngredientLineageDirection,
  IngredientOrigin,
  IngredientVersionRelation,
} from '@genfeedai/contracts';
import type {
  ICredential,
  IImage,
  IIngredient,
  IIngredientVersionHistory,
  IPost,
  IVideo,
} from '@genfeedai/contracts/interfaces';
import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react';

export interface IngredientTimeGroupHeadingProps {
  label: string;
  count: number;
  /**
   * `under-topbar` docks the row on the filters bar. `under-column-header`
   * docks it beneath a sticky list header of the same height.
   */
  placement?: 'under-topbar' | 'under-column-header';
}

export interface IngredientsMediaGridSkeletonProps {
  /** Placeholder tiles to draw. */
  count?: number;
  minColumnWidth?: number;
}

export interface IngredientsMediaGridProps extends IngredientMediaTileOptions {
  /** Shown when `items` is empty. Omit when the caller renders its own empty state. */
  emptyLabel?: string;
  emptyDescription?: string;
  /** Optional call to action rendered in the empty state. */
  emptyActions?: ReactNode;
  items: IIngredient[];
  isLoading: boolean;
  /** Group newest-first lists under time headings. On unless a surface opts out. */
  isTimeGroupingEnabled?: boolean;
  /** Narrower columns for a narrow container; the Library's width by default. */
  minColumnWidth?: number;
  format?: IngredientFormat;
  selectedIds?: string[];
}

export interface IngredientMediaTileProps extends IngredientMediaTileOptions {
  ingredient: IIngredient;
  isSelected: boolean;
}

interface IngredientMediaTileOptions {
  /** Tile action menus and the review overlay. Off for read-only grids. */
  isActionsEnabled?: boolean;
  isDragEnabled?: boolean;
  /** The surface already names the origin, so tiles skip its badge. */
  isOriginBadgeHidden?: boolean;
  onDeleteIngredient?: (ingredient: IIngredient) => void;
  onMarkArchived?: (ingredient: IIngredient) => Promise<void> | void;
  onConvertToPortrait?: (ingredient: IIngredient) => Promise<void> | void;
  onGenerateCaptions?: (ingredient: IIngredient) => Promise<void> | void;
  onReverse?: (ingredient: IIngredient) => Promise<void> | void;
  onMirror?: (ingredient: IIngredient) => Promise<void> | void;
  onSeeDetails?: (ingredient: IIngredient) => Promise<void> | void;
  /** Opens the asset in the full-size preview lightbox directly from a grid tile. */
  onOpenFullSize?: (ingredient: IIngredient) => void;
  onRename?: (ingredient: IIngredient) => void;
  onUpdateParent?: (
    ingredient: IIngredient,
    parentId: string | null,
  ) => Promise<void> | void;
  onRefresh?: () => void;
  onReviewUpdated?: (ingredient: IIngredient) => void;
  onPublishIngredient?: (ingredient: IIngredient) => void;
  onClickIngredient?: (ingredient: IIngredient) => void;
  /** Toggle this asset in the surrounding surface's selection set. */
  onToggleSelection?: (ingredient: IIngredient) => void;
  isPortraiting?: boolean;
  isGeneratingCaptions?: boolean;
  isMirroring?: boolean;
  isReversing?: boolean;
  onScopeChange?: (scope: AssetScope, updatedIngredient?: IIngredient) => void;
  onConvertToVideo?: (ingredient: IIngredient) => void;
  onCopyPrompt?: (ingredient: IIngredient) => void;
  onReprompt?: (ingredient: IIngredient) => void;
}

/**
 * The frame every non-poster masonry tile shares: selection toggle, the
 * processing and failure notices, and the click that inspects the asset.
 */
export interface IngredientTileFrameProps {
  children: ReactNode;
  ingredient: IIngredient;
  isActionsEnabled?: boolean;
  isSelected?: boolean;
  onClickIngredient?: (ingredient: IIngredient) => void;
  onRefresh?: () => void;
  onReprompt?: (ingredient: IIngredient) => void;
  onToggleSelection?: (ingredient: IIngredient) => void;
}

/** An audio, voice or text tile: the frame's props without its children. */
export type IngredientTileProps = Omit<IngredientTileFrameProps, 'children'>;

export interface IngredientReviewActionsProps {
  ingredient: IIngredient;
  onUpdated: (ingredient: IIngredient) => void;
}

/** Hover layer every media grid tile shares: tags, review and provenance. */
export interface IngredientTileOverlaysProps {
  ingredient: IIngredient;
  isOriginBadgeHidden?: boolean;
  /** Review (validate / reject) needs a persisted, actionable asset. */
  isReviewEnabled: boolean;
  onReviewUpdated: (ingredient: IIngredient) => void;
}

/** An asset field a person edits inline in the inspector. */
export type IngredientMetadataField = 'description' | 'label';

export interface IngredientMetadataFieldsProps {
  ingredient: IIngredient;
}

export interface IngredientInspectorRailProps {
  ingredient: IIngredient;
  className?: string;
  /** The ingredient's own page, when it has one; "See details" links there. */
  detailHref?: string;
  /** Runs once the asset is moved to Trash, so the host can close the rail. */
  onDeleted?: (ingredient: IIngredient) => void;
  /** Opens the full-size lightbox; the preview is not interactive without it. */
  onOpenPreview?: () => void;
}

export interface IngredientPromptBlockProps {
  prompt?: string | null;
  className?: string;
}

export interface IngredientOriginBadgeProps {
  origin?: IngredientOrigin | null;
  className?: string;
}

export interface IngredientLineageStripProps {
  /** How far this strip is from the asset on screen; 0 is the asset itself. */
  chainDepth?: number;
  ingredientId: string;
  direction: IngredientLineageDirection;
  className?: string;
}

export interface IngredientUsedInPostsProps {
  ingredientId: string;
  className?: string;
}

export interface IngredientStackStripProps {
  ingredientId: string;
  className?: string;
}

export interface IngredientLineageItemProps {
  ingredient: IIngredient;
}

export interface IngredientVersionHistoryProps {
  ingredientId: string;
  className?: string;
}

export interface IngredientVersionRowProps {
  ingredient: IIngredient;
  isBusy: boolean;
  isActive: boolean;
  number: number;
  onActivate: (versionId: string, number: number) => void;
  relation: IngredientVersionRelation;
}

export interface UseIngredientVersionsResult {
  /** Null until the first load finishes, or when it failed. */
  history: IIngredientVersionHistory | null;
  hasError: boolean;
  isBusy: boolean;
  isLoading: boolean;
  /** Resolves true when the version became active. */
  activate: (versionId: string) => Promise<boolean>;
}

export interface UseIngredientLineageResult {
  items: IIngredient[];
  hiddenCount: number;
  hasNext: boolean;
  isLoading: boolean;
  hasError: boolean;
  loadMore: () => void;
}

export interface IngredientsTypeProps {
  type: string;
}

export interface IngredientSoundProps {
  ingredients: IIngredient[];
  setIngredients: Dispatch<SetStateAction<IIngredient[]>>;
}

export interface IngredientTabsSharingProps {
  ingredient: IIngredient;
  isUpdating?: boolean;
  onUpdateSharing?: (field: string, value: boolean | string) => void;
}

interface IngredientTabsChildrenProps {
  ingredient: IIngredient;
  onUpdate?: () => void;
  format?: string;
}

export interface ExtendedIngredientTabsChildrenProps
  extends IngredientTabsChildrenProps {
  onAddChild?: (child: IIngredient) => void;
  onRemoveChild?: (childId: string) => void;
  onViewChild?: (child: IIngredient) => void;
}

export interface IngredientTabsCaptionsProps {
  ingredient: IIngredient;
  onReload?: () => void;
}

export interface VideoCaptionsDialogProps {
  onClose: () => void;
  video: IIngredient;
}

/**
 * Ingredient detail page props (Next.js page component)
 */
export interface IngredientDetailPageProps {
  params: Promise<{
    id: string;
  }>;
}

/**
 * Ingredient detail content props
 */
export interface IngredientDetailProps {
  type: string;
  id: string;
}

/**
 * Ingredient detail component props
 */
export interface IngredientDetailImageProps {
  image: IImage;
  childIngredients: IIngredient[];

  onVoteIngredient?: (image: IImage) => void;
  onEditImage?: (image: IImage) => void;
  onUpscaleImage?: (image: IImage) => void;
  onPublishImage?: (image: IImage, platform: string) => void;
  onCloneImage?: (image: IImage) => void;
  onConvertToVideo?: (image: IImage) => void;
  onUseAsVideoReference?: (image: IImage) => void;
  onCreateVariation?: (image: IImage) => void;
  onShareImage?: (image: IImage) => void;
  onDownloadImage?: (
    image: IImage,
  ) => undefined | Promise<undefined | Window | null | undefined>;
  onCopyPrompt?: (image: IImage) => void;
  onReprompt?: (image: IImage) => void;
  onUsePrompt?: (image: IImage) => void;
  onSeeDetails?: (image: IImage) => void;
  onUpdateMetadata?: (field: string, value: string) => Promise<unknown>;
  onUpdateSharing?: (
    field: string,
    value: boolean | string,
  ) => Promise<unknown>;
  onScopeChange?: (scope: AssetScope, updatedIngredient?: IIngredient) => void;

  isUpscaling?: boolean;
  isPublishing?: boolean;
  isCloning?: boolean;
  isConvertingToVideo?: boolean;
  isDownloading?: boolean;
  isVoting?: boolean;
  isUpdating?: boolean;
}

export interface IngredientDetailVideoProps {
  video: IVideo;
  childIngredients: IIngredient[];
  credentials?: ICredential[];
  videoRef?: RefObject<HTMLVideoElement | null>;

  onReload?: () => Promise<void>;
  onVoteIngredient?: (video: IVideo) => void;
  onEditVideo?: (video: IVideo) => void;
  onUpscaleVideo?: (video: IVideo) => void;
  onPublishVideo?: (video: IVideo, platform: string) => void;
  onCloneVideo?: (video: IVideo) => void;
  onShareVideo?: (video: IVideo) => void;
  onDownloadVideo?: (
    video: IVideo,
  ) => undefined | Promise<undefined | Window | null | undefined>;
  onCopyPrompt?: (video: IVideo) => void;
  onReprompt?: (video: IVideo) => void;
  onUsePrompt?: (video: IVideo) => void;
  onConvertToGif?: (video: IVideo) => void;
  onReverseVideo?: (video: IVideo) => void;
  onPortraitVideo?: (video: IVideo) => void;
  onMirrorVideo?: (video: IVideo) => void;
  onTrimVideo?: (video: IVideo) => void;
  onGenerateCaptions?: (video: IVideo) => void;
  onAddTextOverlay?: (video: IVideo) => void;
  onSeeDetails?: (video: IVideo) => void;
  onUpdateMetadata?: (field: string, value: string) => Promise<unknown>;
  onUpdateSharing?: (
    field: string,
    value: boolean | string,
  ) => Promise<unknown>;

  isUpscaling?: boolean;
  isPublishing?: boolean;
  isCloning?: boolean;
  isDownloading?: boolean;
  isVoting?: boolean;
  isUpdating?: boolean;
  isConverting?: boolean;
  isReversing?: boolean;
  isPortraiting?: boolean;
  isMirroring?: boolean;
  isTrimming?: boolean;
  isGeneratingCaptions?: boolean;
  isAddingTextOverlay?: boolean;
}

/**
 * Individual tab component props
 */
export interface TabsIngredientInfoProps {
  ingredient: IIngredient;
  onUpdate?: (data: Partial<IIngredient>) => void;
  onUpdateMetadata?: (field: string, value: string) => Promise<unknown>;
  isEditable?: boolean;
  isUpdating?: boolean;
}

export interface IngredientTabsPromptsProps {
  ingredient: IIngredient;
  showHistory?: boolean;
  onPromptEdit?: (prompt: string) => void;
  isEditable?: boolean;
}

export interface IngredientTabsPostsProps {
  ingredient: IIngredient;
  posts?: IPost[];
  onPublish?: (platform: string) => void;
  onUnpublish?: (publicationId: string) => void;
  isLoading?: boolean;
}

/**
 * Ingredient filter props
 */

/**
 * Selection actions bar props
 */
export interface SelectionActionsBarProps {
  canMerge?: boolean;
  canPublishCampaign?: boolean;
  count: number;
  isMerging?: boolean;
  onBulkDelete: () => void;
  /** Set inside Trash, where it takes the place of the delete action. */
  onBulkRestore?: () => void;
  onClear: () => void;
  onDownload?: () => void;
  onMerge?: () => void;
  onPublishCampaign?: () => void;
  /** `subtopbar` joins the pinned library filters instead of floating. */
  placement?: 'overlay' | 'subtopbar';
  /** The bulk tag control, rendered beside the other constructive actions. */
  tagAction?: ReactNode;
  /** Moves the selection into a folder, beside the other actions. */
  moveAction?: ReactNode;
  /** Asks teammates to review the selection, beside the other actions. */
  reviewAction?: ReactNode;
}

export interface IngredientThumbnailProps {
  alt: string;
  className?: string;
  ingredient: IIngredient | undefined;
  /** Fixed pixel size. Omit to fill the positioned parent instead. */
  size?: number;
  /** `sizes` hint for a filling image. */
  sizes?: string;
  isPriority?: boolean;
  testId?: string;
  title?: string;
}
