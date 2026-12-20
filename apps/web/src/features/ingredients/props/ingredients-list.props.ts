import type { PromptTextareaSchema } from '@genfeedai/client/schemas';
import type {
  AssetScope,
  IngredientCategory,
  ModalEnum,
  PageScope,
} from '@genfeedai/contracts';
import type { LibraryViewMode } from '@genfeedai/contracts/constants';
import type {
  IElementBlacklist,
  IElementCamera,
  IElementMood,
  IElementStyle,
  IFolder,
  IFontFamily,
  IIngredient,
  IModel,
  IPreset,
  ISound,
  ITag,
} from '@genfeedai/contracts/interfaces';
import type { CrunVideoPromptBinding } from '@genfeedai/props/studio/prompt-bar.props';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { IngredientsTypeProps } from '@/props/content/ingredient.props';
import type {
  FailedIngredientsRecoveryProps,
  UseFailedIngredientRecoveryReturn,
} from '@/props/content/ingredient-recovery.props';

type ImageToVideoPromptDraft = Partial<PromptTextareaSchema> & {
  isValid: boolean;
};

type ImageToVideoPromptSubmit = PromptTextareaSchema & {
  isValid: boolean;
};

export interface IngredientsListProps extends IngredientsTypeProps {
  folderNavigation?: 'content' | 'shell';
  scope?: PageScope.SUPERADMIN | PageScope.ORGANIZATION | PageScope.BRAND;
}

export interface IngredientsListHeaderProps {
  selectedCount: number;
  canMerge: boolean;
  canPublishCampaign?: boolean;
  isMerging: boolean;
  onClearSelection: () => void;
  onBulkDelete: () => void;
  /** Set only while browsing Trash: offered in place of onBulkDelete. */
  onBulkRestore?: () => void;
  onDownload?: () => void;
  onMerge: () => void;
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

export interface IngredientsListSidebarProps {
  scope: PageScope;
  folders: IFolder[];
  selectedFolderId?: string;
  isLoading: boolean;
  onSelectFolder: (folder: IFolder | null) => void;
  onDropIngredient: (ingredient: IIngredient, folder: IFolder | null) => void;
  onCreateFolder: () => void;
}

export interface IngredientsListContentProps {
  excludesValidatedAssets?: boolean;
  /** The list shows deleted assets, so an empty one is an empty Trash. */
  isTrash?: boolean;
  /**
   * The Imported page: tiles skip the origin badge the page already names, and
   * an empty list talks about imports.
   */
  isImportedOnly?: boolean;
  recovery?: Omit<
    FailedIngredientsRecoveryProps,
    | 'ingredients'
    | 'selectedIds'
    | 'onSelectionChange'
    | 'onInspect'
    | 'isActionsEnabled'
  >;
  type: string;
  /** Plural label of the active Library type chips, when exactly one applies. */
  activeTypeLabel?: string;
  scope: PageScope;
  singularType: IngredientCategory | string;
  viewMode?: LibraryViewMode;
  formatFilter?: string;
  isLoading: boolean;
  filteredIngredients: IIngredient[];
  hasFilteredEmptyState: boolean;
  selectedIngredientIds: string[];
  isActionsEnabled: boolean;
  isDragEnabled: boolean;
  isPortraiting: boolean;
  isGeneratingCaptions: boolean;
  isMirroring?: boolean;
  isReversing?: boolean;
  onSelectionChange: (selectedIds: string[]) => void;
  onDeleteIngredient: (ingredient: IIngredient) => void;
  onArchiveIngredient: (ingredient: IIngredient) => Promise<void> | void;
  onConvertToPortrait: (ingredient: IIngredient) => Promise<void> | void;
  onGenerateCaptions: (ingredient: IIngredient) => Promise<void> | void;
  onReverse?: (ingredient: IIngredient) => Promise<void> | void;
  onMirror?: (ingredient: IIngredient) => Promise<void> | void;
  onUpdateParent: (
    ingredient: IIngredient,
    parentId: string | null,
  ) => Promise<void> | void;
  onRefresh: () => void;
  onPublishIngredient: (ingredient: IIngredient) => void;
  onOpenLightbox: (ingredient: IIngredient) => boolean;
  onClearFilters: () => void;
  onSetIngredients: Dispatch<SetStateAction<IIngredient[]>>;
  onScopeChange: (scope: AssetScope, updatedIngredient?: IIngredient) => void;
  onConvertToVideo?: (ingredient: IIngredient) => void;
  onCopyPrompt?: (ingredient: IIngredient) => void;
  onReprompt?: (ingredient: IIngredient) => void;
}

export interface IngredientsListFooterProps {
  scope: PageScope;
  brandId?: string | null;
  mediaIngredients: IIngredient[];
  lightboxOpen: boolean;
  lightboxIndex: number;
  onCloseLightbox: () => void;
  onFolderModalConfirm: (isRefreshing?: boolean) => void;
  showFolderModal?: boolean;
}

export interface UseIngredientsListReturn {
  failedRecovery: UseFailedIngredientRecoveryReturn;
  type: string;
  scope: PageScope;
  singularType: IngredientCategory | string;
  formatFilter?: string;
  isLoading: boolean;
  isUsingCache?: boolean;
  cachedAt?: string | null;
  loadError: string | null;
  isLoadingFolders: boolean;
  isMerging: boolean;
  /** Older assets remain beyond the loaded pages. */
  hasMoreIngredients: boolean;
  isLoadingMoreIngredients: boolean;
  loadMoreIngredients: () => Promise<void>;
  ingredients: IIngredient[];
  setIngredients: Dispatch<SetStateAction<IIngredient[]>>;
  filteredIngredients: IIngredient[];
  mediaIngredients: IIngredient[];
  hasFilteredEmptyState: boolean;
  folders: IFolder[];
  selectedFolderId?: string;
  selectedIngredientIds: string[];
  setSelectedIngredientIds: Dispatch<SetStateAction<string[]>>;
  isActionsEnabled: boolean;
  isDragEnabled: boolean;
  isPortraiting: boolean;
  isGeneratingCaptions: boolean;
  isMirroring: boolean;
  isReversing: boolean;
  lightboxOpen: boolean;
  lightboxIndex: number;
  brandId?: string | null;
  handleRefresh: (isRefreshing?: boolean) => Promise<void>;
  clearFilters: () => void;
  handleScopeChange: (
    scope: AssetScope,
    updatedIngredient?: IIngredient,
  ) => Promise<void>;
  handleDeleteIngredient: (ingredient: IIngredient) => void;
  handleArchiveIngredient: (ingredient: IIngredient) => Promise<void>;
  handleConvertToPortrait: (ingredient: IIngredient) => Promise<void>;
  handleGenerateCaptions: (ingredient: IIngredient) => Promise<void>;
  handleReverse: (ingredient: IIngredient) => Promise<void>;
  handleMirror: (ingredient: IIngredient) => Promise<void>;
  handleUpdateParent: (
    ingredient: IIngredient,
    parentId: string | null,
  ) => Promise<void>;
  handleCopyPrompt: (ingredient: IIngredient) => void;
  handleReprompt: (ingredient: IIngredient) => void;
  handleSelectFolder: (folder: IFolder | null) => void;
  handleFolderDrop: (
    ingredient: IIngredient,
    folder: IFolder | null,
  ) => Promise<void>;
  handleCreateFolder: () => void;
  handleFolderModalConfirm: (isRefreshing?: boolean) => void;
  handleMerge: () => Promise<void>;
  handleClearSelection: () => void;
  handleBulkDelete: () => void;
  handleBulkRestore: () => Promise<void>;
  openIngredientModal: (modalId: ModalEnum, ingredient?: IIngredient) => void;
  openLightboxForIngredient: (ingredient: IIngredient) => boolean;
  closeLightbox: () => void;
  handleConvertToVideo?: (ingredient: IIngredient) => void;
  imageToVideoCrunBinding?: CrunVideoPromptBinding;
  imageToVideoTarget?: IIngredient | null;
  imageToVideoPromptData?: ImageToVideoPromptDraft;
  isImageToVideoGenerating?: boolean;
  handleImageToVideoPromptChange?: (data: ImageToVideoPromptDraft) => void;
  handleImageToVideoSubmit?: (data: ImageToVideoPromptSubmit) => void;
  handleCloseImageToVideoModal?: () => void;
  videoModels?: IModel[];
  presets?: IPreset[];
  moods?: IElementMood[];
  styles?: IElementStyle[];
  cameras?: IElementCamera[];
  sounds?: ISound[];
  tags?: ITag[];
  fontFamilies?: IFontFamily[];
  blacklists?: IElementBlacklist[];
}
