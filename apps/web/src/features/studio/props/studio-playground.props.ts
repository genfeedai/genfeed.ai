import type { StudioCharacterMentionSubmitInput } from '@genfeedai/agent/types/mention.types';
import type { SavedGenerationModel } from '@genfeedai/agent/utils/generation-model-choice.util';
import type { IngredientFormat } from '@genfeedai/contracts';
import type { SeasonalPreset } from '@genfeedai/contracts/constants/seasonal-presets.constant';
import type { StudioSystemPreset } from '@genfeedai/contracts/constants/studio-system-presets.constant';
import type {
  HeyGenGender,
  IIngredient,
  IModel,
  IStudioLook,
  KnowledgeSelection,
} from '@genfeedai/contracts/interfaces';
import type { AgentGenerationQuoteRequest } from '@genfeedai/contracts/interfaces/ai/agent-generation-quote.interface';
import type {
  StudioGenerationCostEstimate,
  StudioPlaygroundJob,
  StudioPlaygroundReferenceRole,
  StudioPlaygroundSettings,
  StudioPlaygroundType,
  StudioSubmitOptions,
} from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import type { CharacterMentionSubmitResult } from '@genfeedai/helpers/content/character-mention.util';
import type { MasonryTransformActions } from '@genfeedai/props/content/masonry.props';
import type {
  PromptCommand,
  PromptCommandContext,
} from '@genfeedai/props/prompt-bars/prompt-command.props';
import type { PromptEditorDocumentSeed } from '@genfeedai/props/prompt-bars/prompt-editor.props';
import type {
  PromptBarAttachedAsset,
  UseCrunGenerationQuoteReturn,
} from '@genfeedai/props/studio/prompt-bar.props';
import type { AnyExtension, JSONContent } from '@tiptap/core';
import type { ReactElement, ReactNode } from 'react';
import type { PromptBarContextGroup } from '@/features/studio/props/prompt-bar-context-row.props';

/** Results-grid filter: one asset type, or every type at once. */
export type StudioPlaygroundFilter = StudioPlaygroundType | 'all';

export interface StudioIdentityFieldsProps {
  isDisabled?: boolean;
  onChange: (patch: Partial<StudioPlaygroundSettings>) => void;
  settings: StudioPlaygroundSettings;
  type: StudioPlaygroundType;
}

export interface StudioIdentityVoiceRowProps {
  gender?: HeyGenGender | null;
  isDisabled?: boolean;
  isSelected: boolean;
  name: string;
  onSelect: () => void;
  previewUrl?: string;
  source: string;
}

/** Everyday and seasonal presets share application behavior, but separate menus. */
export type StudioComposerPreset = Omit<StudioSystemPreset, 'key'> & {
  key: StudioSystemPreset['key'] | SeasonalPreset['key'];
};

export interface StudioPresetCommandCollection {
  label: string;
  presets: readonly StudioComposerPreset[];
}

export interface StudioPresetCommandLabels {
  presets: string;
  savedLooks: string;
}

/** What a `/` preset command applies: a built-in preset or a saved look. */
export interface StudioPresetCommandTarget {
  look?: IStudioLook;
  systemPreset?: StudioComposerPreset;
}

export interface StudioPresetCommands {
  commands: PromptCommand[];
  targets: ReadonlyMap<string, StudioPresetCommandTarget>;
}

export interface StudioPlaygroundComposerContextGroups {
  recent?: PromptBarContextGroup;
  selection?: PromptBarContextGroup;
}

export interface StudioPlaygroundComposerProps {
  /** Whose saved default model applies; absent when the user picked or nothing is saved. */
  savedModelSource?: SavedGenerationModel['source'];
  /** Blocks before quote/spend confirmation when inline prompt validation fails. */
  isPromptInvalid?: boolean;
  /** An image goes in with the prompt, so choices resolve to models that take one. */
  hasImageInput?: boolean;
  isCrunRestoreBlocked?: boolean;
  crunQuote?: UseCrunGenerationQuoteReturn;
  crunReferenceCount?: number;
  crunStartFrameId?: string;
  crunEndFrameId?: string;
  attachedAssets: PromptBarAttachedAsset[];
  /**
   * Page context for the row above the prompt: the selected asset and its
   * actions replace the presets; recent assets follow them.
   */
  contextGroups?: StudioPlaygroundComposerContextGroups;
  documentSeed?: PromptEditorDocumentSeed | null;
  extraExtensions?: readonly AnyExtension[];
  isDragActive?: boolean;
  isListening: boolean;
  isLoadingModels: boolean;
  isTranscribing: boolean;
  isUploading: boolean;
  /** A generation is generating and the server can cancel it: Stop takes the slot. */
  isStopAvailable?: boolean;
  /** A submit is being sent to the provider: the send button shows loading. */
  isSubmitting?: boolean;
  models: readonly IModel[];
  /** Status or recovery notice pinned inside the composer shell, never above it. */
  notice?: ReactNode;
  onExpand?: () => void;
  onAddFiles: (files: File[], role?: StudioPlaygroundReferenceRole) => void;
  onOpenLibrary: (role?: StudioPlaygroundReferenceRole) => void;
  /** Hands this type's presets and saved looks to the shared `/` menu. */
  onPromptCommandContextChange?: (context: PromptCommandContext | null) => void;
  onPromptChange: (value: string) => void;
  onPromptDocumentChange?: (document: JSONContent) => void;
  onRemoveAttachedAsset: (assetId: string) => void;
  onResetSettings: () => void;
  onSettingsChange: (patch: Partial<StudioPlaygroundSettings>) => void;
  onStartListening: () => void;
  /** Cancels the newest run that is still generating. */
  onStopGeneration?: () => void | Promise<void>;
  onStopListening: () => void;
  onSubmit: (options?: StudioSubmitOptions) => void;
  onTypeChange: (type: StudioPlaygroundType) => void;
  prompt: string;
  settings: StudioPlaygroundSettings;
  /** Org Voice Control is on and the browser can record; the composer decides placement. */
  isVoiceInputAvailable: boolean;
  type: StudioPlaygroundType;
}

/**
 * What a Studio submit is priced from. A server-priced generation names the
 * request for the model it submits, or an Auto request plus a builder for the
 * model that request resolves to; a quote that exists already (Crun, avatar)
 * is passed as is; a type with no price (voice) submits without one.
 */
export type StudioSpendSource =
  | { kind: 'unpriced' }
  | {
      kind: 'known';
      credits: number;
      /** The render uses the organization's own key, so no credits are held. */
      isByok?: boolean;
    }
  | {
      kind: 'server';
      /** Auto: the server picks the model; null when a model is chosen. */
      autoRequest: AgentGenerationQuoteRequest | null;
      /** The request for the chosen model, or for one Auto resolved to. */
      buildRequest: (
        modelKey: string | undefined,
      ) => AgentGenerationQuoteRequest | null;
    };

export interface StudioSpendQuoteInput {
  models: readonly IModel[];
  /** The chosen model, so the submit can say what it does with the output. */
  modelKey?: string;
  source: StudioSpendSource;
}

export interface StudioFailedIngredientRecoveryActions {
  onRetryFailedIngredient(ingredient: IIngredient): void;
  onReviewFailedIngredient(ingredient: IIngredient): Promise<void>;
  isRecovering: boolean;
  retriedIds: readonly string[];
}

export interface StudioPlaygroundAssetActions {
  onReviewUpdated?: (asset: IIngredient) => void;
  transformActions?: MasonryTransformActions;
  failedRecovery?: StudioFailedIngredientRecoveryActions;
  onCancelGeneration?: (job: StudioPlaygroundJob) => void | Promise<void>;
  onClickIngredient: (ingredient: IIngredient) => void;
  onConvertToVideo: (ingredient: IIngredient) => void;
  onCopyPrompt: (ingredient: IIngredient) => void | Promise<void>;
  onCreateVariation: (ingredient: IIngredient) => void;
  onDeleteIngredient: (ingredient: IIngredient) => void;
  onMarkArchived: (ingredient: IIngredient) => void | Promise<void>;
  onMarkRejected: (ingredient: IIngredient) => void | Promise<void>;
  onMarkValidated: (ingredient: IIngredient) => void | Promise<void>;
  onOpenInEditor: (ingredient: IIngredient) => void;
  onPublishIngredient: (ingredient: IIngredient) => void;
  onRefresh: () => void;
  onRemoveGeneration: (job: StudioPlaygroundJob) => void;
  onResize: (
    ingredient: IIngredient,
    format: IngredientFormat,
  ) => void | Promise<void>;
  onSeeDetails: (ingredient: IIngredient) => void;
  onToggleFavorite: (ingredient: IIngredient) => void | Promise<void>;
  onUseAsVideoReference: (ingredient: IIngredient) => void;
}

/**
 * A first-run idea for one kind of Studio output. Copy lives in next-intl
 * under `pages.studioPlayground.starterIdeas.<id>`.
 */
export interface StudioPlaygroundStarterIdea {
  aspectRatio?: string;
  /** Template used when the brand has a character to tag. */
  characterPromptTemplate?: string;
  id:
    | 'avatarIntro'
    | 'cinematicVideo'
    | 'productAd'
    | 'productPhoto'
    | 'soundtrack'
    | 'voiceover';
  instrumental?: boolean;
  promptTemplate?: string;
  /** Decorative CDN thumbnail shown on the card. */
  thumbnailUrl: string;
  type: StudioPlaygroundType;
  /** Image and video ideas can insert a real `@character` chip. */
  usesCharacter: boolean;
  /** Product photo and product ad attach a brand product still. */
  usesProductReference: boolean;
}

/** Brand-kit product still a starter card can attach. The card chooses the role. */
export interface StudioPlaygroundStarterProductReference {
  id: string;
  /** Kit display name. The card supplies a fallback when this is absent. */
  label?: string;
  previewUrl: string;
}

/** Product still written onto the composer when a product idea is chosen. */
interface StudioPlaygroundStarterAttachedProduct {
  id: string;
  label: string;
  previewUrl: string;
  role: StudioPlaygroundReferenceRole;
}

/** What a starter card applies: rich prompt plus the setup that idea is known for. */
export interface StudioPlaygroundStarterSelection {
  /** The agent proposal's prompt, so a generation from it is recorded as agent-authored. */
  agentPrompt?: string;
  aspectRatio?: string;
  content: JSONContent;
  instrumental?: boolean;
  /** Set when a product idea has no product still, so the library can supply one. */
  openLibraryRole?: StudioPlaygroundReferenceRole;
  productReference?: StudioPlaygroundStarterAttachedProduct;
  promptTemplate?: string;
  seedId: string;
  type: StudioPlaygroundType;
}

/** The `@` chip a starter idea can insert. Matches `characterMention` attrs. */
export interface StudioPlaygroundStarterCharacter {
  handle: string;
  id: string;
  label: string;
}

/** A brand character the starter row may tag. Prefer one with a reference image. */
export interface StudioPlaygroundStarterCharacterCandidate
  extends StudioPlaygroundStarterCharacter {
  hasReferenceImage?: boolean;
}

/**
 * The Playground's empty state: the agent's drafts for the brand (#7341) and
 * the starter ideas, as the same suggested prompt cards the agent shows.
 */
export interface StudioPlaygroundEmptyStateProps {
  brandId?: string;
  character?: StudioPlaygroundStarterCharacter;
  isDisabled?: boolean;
  offeringKind?: 'physical' | 'service' | 'software' | 'unknown';
  onSelect: (selection: StudioPlaygroundStarterSelection) => void;
  productReference?: StudioPlaygroundStarterProductReference;
  type: StudioPlaygroundType;
}

export interface StudioPlaygroundResultsProps {
  assetActions: StudioPlaygroundAssetActions;
  isLoading: boolean;
  jobs: readonly StudioPlaygroundJob[];
  onReprompt: (job: StudioPlaygroundJob) => void;
  onSelect: (job: StudioPlaygroundJob) => void;
  /**
   * Ready assets the open composer can accept. Omit to keep every ready
   * image, edit, video, and avatar actionable.
   */
  isUseAsReferenceEnabled?: (job: StudioPlaygroundJob) => boolean;
  /** Attaches a ready asset to the open composer without changing its type. */
  onUseAsReference?: (job: StudioPlaygroundJob) => void;
  /** Successful Inspector preview retries, keyed by job id. */
  previewRevisions?: Readonly<Record<string, number>>;
  selectedJobId?: string | null;
}

export interface StudioPlaygroundCardProps {
  assetActions: StudioPlaygroundAssetActions;
  isSelected?: boolean;
  job: StudioPlaygroundJob;
  /** The job this one was transformed from, when it is in the gallery. */
  parentJob?: StudioPlaygroundJob | null;
  onReprompt: (job: StudioPlaygroundJob) => void;
  onSelect: (job: StudioPlaygroundJob) => void;
  /**
   * False when the open composer cannot accept this asset. Omit to show the
   * action for every ready image, edit, video, and avatar.
   */
  isUseAsReferenceEnabled?: boolean;
  /** Attaches a ready asset to the open composer without changing its type. */
  onUseAsReference?: (job: StudioPlaygroundJob) => void;
  /**
   * Bumped after the Inspector recovers this asset's saved preview. A new
   * value clears the card's preview failure and reauthorizes its media.
   */
  previewRevision?: number;
}

export interface StudioPlaygroundFailureDetailsDialogProps {
  isOpen: boolean;
  modelLabel: string;
  onOpenChange: (isOpen: boolean) => void;
  onRemove: () => void;
  onReprompt: () => void;
  prompt: string;
  /** The provider's own error text, shown whole. */
  rawError?: string | null | undefined;
  typeLabel: string;
}

export interface StudioPlaygroundInspectorProps {
  onAnimate?: (ingredient: IIngredient) => void;
  onOpenInEditor?: (ingredient: IIngredient) => void;
  transformActions?: MasonryTransformActions;
  isFocused?: boolean;
  job: StudioPlaygroundJob;
  onOpenPreview?: () => void;
  /**
   * A retried saved preview actually loaded. `recoveredUrl` is the freshly
   * read stored URL when one was re-read (legacy delivery), else undefined.
   */
  onPreviewRecovered?: (
    job: StudioPlaygroundJob,
    recoveredUrl: string | undefined,
  ) => void;
  /** Attaches a finished image to the composer as an image reference. */
  /** Removes a failed generation; the header offers it only when one failed. */
  onRemove?: (job: StudioPlaygroundJob) => void;
  onRemix: (job: StudioPlaygroundJob) => void;
  onEdit?: (job: StudioPlaygroundJob) => void;
  onSelect: (job: StudioPlaygroundJob) => void;
  onUseInPost: (ingredient: IIngredient) => void;
  /** Attaches the asset to the composer under its reference role. */
  onUseAsReference?: (job: StudioPlaygroundJob) => void;
  /** False when the current composer type cannot take this asset as a reference. */
  isUseAsReferenceEnabled?: boolean;
  onVary: (job: StudioPlaygroundJob) => void;
  /** The asset this one was transformed from (extend, upscale, reframe, …). */
  parentJob?: StudioPlaygroundJob;
  runJobs: readonly StudioPlaygroundJob[];
}

/** One asset's successful Inspector preview retry, as the gallery applies it. */
export interface StudioPlaygroundPreviewRecovery {
  revision: number;
  /** The gallery URL that failed; the override applies only while it is current. */
  staleUrl?: string;
  /** The freshly read stored URL, when the retry re-read one. */
  url?: string;
}

export interface StudioPlaygroundFocusedPreviewProps {
  children: ReactElement;
  job: StudioPlaygroundJob;
  jobs: readonly StudioPlaygroundJob[];
  onClose: () => void;
  onSelect: (job: StudioPlaygroundJob) => void;
}

export interface StudioPlaygroundFocusedThumbnailProps {
  job: StudioPlaygroundJob;
  isSelected: boolean;
  onSelect: (job: StudioPlaygroundJob) => void;
}

export interface StudioGenerationSummaryProps {
  children: ReactElement;
  isDisabled?: boolean;
  label: string;
  crunQuote?: UseCrunGenerationQuoteReturn;
  estimate: StudioGenerationCostEstimate;
  /** Auto mode: the routed model is unknown, so there is no cost to judge. */
  isEstimateHidden?: boolean;
  model?: IModel;
  /** The quote opened: the owner can refresh what depends on the user's latest attempts. */
  onOpen?: () => void;
  /** Above 0, a retry of this exact brief earns credits back and says so. */
  retryCreditBackCredits?: number;
  /** Names the model and says whose saved default set it. */
  savedModelSource?: SavedGenerationModel['source'];
  type: StudioPlaygroundType;
}

export interface PrepareCrunGenerationIntentProps {
  document: unknown;
  existingReferenceIds: readonly string[];
  modelLimit?: StudioCharacterMentionSubmitInput['modelLimit'];
  prompt: string;
  resolvePromptCommands: (prompt: string) => {
    content: string;
    skillSlugs: string[];
  };
  resolveCharacterMentions: (input: {
    document: unknown;
    existingReferenceIds: readonly string[];
    modelLimit?: StudioCharacterMentionSubmitInput['modelLimit'];
    text: string;
  }) => CharacterMentionSubmitResult;
}

export interface BuildStudioCrunQuoteRequestProps {
  model?: IModel;
  settings: StudioPlaygroundSettings;
  promptText: string;
  references: string[];
  brandId: string;
  requestedSkillSlugs?: string[];
  knowledge?: KnowledgeSelection;
  harness?: boolean;
}

export interface BuildStudioCrunVideoQuoteRequestProps
  extends BuildStudioCrunQuoteRequestProps {
  endFrameId?: string;
  parentId?: string;
}
