import type { AgentWorkObjectMaterial } from '@genfeedai/contracts/interfaces/ai/agent-work-object.interface';
import type {
  AssetScope,
  IngredientCategory,
  IngredientFormat,
  IngredientOrigin,
  IngredientRelationKind,
  IngredientStatus,
  LibraryReviewState,
  QualityStatus,
  TransformationCategory,
} from '../..';
import type { WinnerSignal } from '../../types/winner-signal';
import type { GenerationEntry } from '../content/generation-entry.interface';
import type { GenerationHarnessReceipt } from '../content/generation-harness.interface';
import type { MediaDeliveryGrant } from '../content/media-delivery.interface';
import type {
  IAsset,
  IBaseEntity,
  IBrand,
  ICaption,
  IEvaluation,
  IFolder,
  IMetadata,
  IOrganization,
  IPost,
  IPrompt,
  ITag,
  ITraining,
  IUser,
} from '../index';
import type { ImageEditingRecipe } from '../studio/image-editing.interface';

/** A carousel as the Library shows it: one cover tile and the count behind it. */
export interface IIngredientStack {
  postId: string;
  count: number;
}

/** The best winning post an asset was used in, by the shared winner rules. */
export interface IIngredientPerformance {
  postId: string;
  platform: string;
  /** The signal that beat the account's usual result by the most. */
  signal: WinnerSignal;
  /** How many times the account's usual result the post reached. */
  ratio: number;
  tier: 'outlier' | 'breakout';
}

export interface IIngredient extends IBaseEntity {
  generationEntry?: GenerationEntry;
  imageEdit?: ImageEditingRecipe;
  generationHarness?: GenerationHarnessReceipt | null;
  isEnhancementFailed?: boolean;
  agentWorkObject?: AgentWorkObjectMaterial;
  userId?: string | null;
  organizationId?: string | null;
  brandId?: string | null;
  parentId?: string | null;
  promptId?: string | null;
  metadataId?: string | null;
  folderId?: string | null;
  trainingId?: string | null;
  category: IngredientCategory;
  status: IngredientStatus;
  transformations?: TransformationCategory[];
  order?: number;
  version?: number;
  seed?: number;
  text?: string;
  user: IUser | string;
  organization: IOrganization | string;
  brand?: IBrand | string;
  parent?: IIngredient | string | null;
  sources?: IIngredient[] | string[];
  prompt?: IPrompt | string | null;
  script?: IIngredient | string;
  references?: IAsset[] | string[];
  metadata?: IMetadata | string;
  folder?: IFolder | string | null;
  training?: ITraining | string;
  model?: string;
  style?: string;
  provider?: string;
  camera?: string;
  mood?: string;
  blacklist?: string[];
  sounds?: string[];
  width?: number;
  height?: number;
  aspectRatio?: string;
  format?: IngredientFormat;
  ingredientFormat?: IngredientFormat;
  mediaDelivery?: MediaDeliveryGrant;
  cdnUrl?: string | null;
  s3Key?: string | null;
  thumbnailUrl?: string;
  ingredientUrl?: string;
  brandLogoUrl?: string;
  metadataLabel?: string;
  metadataDescription?: string;
  metadataWidth?: number;
  metadataHeight?: number;
  metadataExtension?: string;
  metadataDuration?: number;
  metadataSize?: number;
  metadataModel?: string;
  metadataModelLabel?: string;
  metadataStyle?: string;
  metadataStatus?: string;
  metadataTags?: ITag[];
  promptText?: string;
  tags?: ITag[];
  posts?: IPost[];
  scope: AssetScope;
  isHighlighted: boolean;
  /** Community gallery views, once a day per visitor (#9670). */
  viewCount?: number;
  /** Community gallery clicks on Recreate in Genfeed, once a day per visitor. */
  recreateCount?: number;
  isDefault: boolean;
  isFavorite: boolean;
  /** ISO time the retention sweep deleted the file; the media no longer exists. */
  storageExpiredAt?: string | null;
  isSelected?: boolean;
  isActive?: boolean;
  isPlaying?: boolean;
  totalVotes: number;
  totalChildren: number;
  hasVoted: boolean;
  isVoteAnimating: boolean;
  youtubeUrl?: string;
  tiktokUrl?: string;
  instagramUrl?: string;
  twitterUrl?: string;
  publishedAt?: string;
  personaSlug?: string;
  /** Permanent origin; set once at creation (`UNKNOWN` only for legacy rows). */
  origin?: IngredientOrigin;
  /** Relation to the parent asset; absent for links written before it existed (#7395). */
  relationKind?: IngredientRelationKind | null;
  reviewStatus?: string;
  qualityStatus?: QualityStatus;
  contentRating?: string;
  campaign?: string;
  evaluation?: IEvaluation | null;
  /** Summed teammate-review state; null when no review was requested. */
  reviewState?: LibraryReviewState | null;
  /**
   * Set on the cover of a multi-image post when the Library list is stacked
   * (`stacks=true`): the post whose ordered media it covers and the slide count.
   */
  stack?: IIngredientStack | null;
  /** Set when the asset was used in a winning post; null otherwise. */
  performance?: IIngredientPerformance | null;
  /**
   * Generation ledger, serialized from the row that produced the asset. A
   * FAILED asset carries the provider's reason in `generationError`; the
   * Library list surfaces it instead of a bare red chip.
   */
  generationError?: string | null;
  generationCompletedAt?: string | null;
  generationProviderFinishedAt?: string | null;
  generationPrompt?: string | null;
  modelUsed?: string | null;
  fileSize?: number | null;
  mimeType?: string | null;
  altText?: string | null;
}

export interface IVideoCaption {
  caption: ICaption | string;
  language: string;
  format: string;
}

export interface IVideo extends IIngredient {
  duration?: number;
  language?: string;
  resolution?: string;
  hasAudio?: boolean;
  promptTemplate?: string;
  templateVersion?: number;
}

export interface IImage extends IIngredient {
  colorSpace?: string;
  hasAlpha?: boolean;
  promptTemplate?: string;
  templateVersion?: number;
}

export interface IAudio extends IIngredient {
  duration?: number;
  isPlaying?: boolean;
}

export interface IMusic extends IIngredient {
  duration?: number;
  isPlaying?: boolean;
}

export interface IVoice extends IAudio {
  language?: string;
  gender?: string;
  isPlaying?: boolean;
}

export interface IAvatar extends IIngredient {
  voice?: IVoice;
  duration?: number;
}

export interface IGIF extends IIngredient {
  duration?: number;
  isLooping?: boolean;
}

export interface ISound extends IIngredient {
  key?: string;
  label?: string;
  description?: string;
  isActive?: boolean;
  isPlatformDefault?: boolean;
  sortOrder?: number;
}

export type IngredientModelMap = {
  avatars: IAvatar;
  videos: IVideo;
  images: IImage;
  gifs: IGIF;
  voices: IVoice;
  musics: IMusic;
  ingredients: IIngredient;
};

export type IngredientInstanceMap = {
  avatars: IAvatar;
  videos: IVideo;
  images: IImage;
  gifs: IGIF;
  voices: IVoice;
  musics: IMusic;
  ingredients: IIngredient;
};

export interface IBulkDeleteResult {
  deleted: string[];
  failed: string[];
  message: string;
}

/** Outcome of taking assets back out of Trash, id by id. */
export interface IBulkRestoreResult {
  failed: string[];
  restored: string[];
}

export interface IBulkDeleteRequest {
  type: string;
  ids: string[];
}
