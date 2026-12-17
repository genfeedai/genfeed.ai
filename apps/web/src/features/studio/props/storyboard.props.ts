import type {
  BrandRemixDraftEdits,
  BrandRemixRunView,
} from '@genfeedai/contracts/api-types/contracts/brand-remix-run.contract';
import type { BrandRemixRunSummary } from '@genfeedai/contracts/api-types/contracts/brand-remix-run-summary.contract';
import type { QuoteBrandRemixScenes } from '@genfeedai/contracts/api-types/contracts/brand-remix-scene.contract';
import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import type {
  StoryboardARollQuote,
  StoryboardLongFormAssembly,
  StoryboardLongFormEstimate,
  StoryboardPresenterTrack,
} from '@genfeedai/contracts/api-types/contracts/storyboard-a-roll.contract';
import type {
  QuoteStoryboardAssets,
  StoryboardAssetEntry,
  StoryboardAssetGeneration,
  StoryboardAssetQuote,
} from '@genfeedai/contracts/api-types/contracts/storyboard-asset-bible.contract';
import type { StoryboardCharacterReplacement } from '@genfeedai/contracts/api-types/contracts/storyboard-character-replace.contract';
import type {
  StoryboardCastMember,
  StoryboardCutaway,
  StoryboardReferenceRole,
  StoryboardSegment,
  StoryboardShot,
} from '@genfeedai/contracts/api-types/contracts/storyboard-plan.contract';
import type { StoryboardRun } from '@genfeedai/contracts/api-types/contracts/storyboard-run.contract';
import type {
  StoryboardRunCapabilities,
  StoryboardVideoModelCapability,
} from '@genfeedai/contracts/api-types/contracts/storyboard-run-capabilities.contract';
import type { StoryboardRunSummary } from '@genfeedai/contracts/api-types/contracts/storyboard-run-summary.contract';
import type {
  StoryboardShotRender,
  StoryboardShotRenderQuote,
  StoryboardShotRenderStage,
} from '@genfeedai/contracts/api-types/contracts/storyboard-shot-render.contract';
import type { StoryboardSlideshowPost } from '@genfeedai/contracts/api-types/contracts/storyboard-slideshow-tool.contract';
import type { StoryboardSourceSelector } from '@genfeedai/contracts/api-types/contracts/storyboard-source.contract';
import type { StoryboardStillQuote } from '@genfeedai/contracts/api-types/contracts/storyboard-still.contract';
import type { MetaSpecialAdCategory } from '@genfeedai/contracts/constants/meta-special-ad-category.constant';
import type {
  IIngredient,
  StoryboardRunRecipe,
  StoryboardRunSelectOption,
} from '@genfeedai/contracts/interfaces';
import type { ReactNode, Ref } from 'react';

interface StoryboardWorkspaceReference {
  readonly id: string;
  readonly title: string;
  readonly group: string;
  readonly kind: 'image' | 'video';
  readonly url?: string;
  readonly onRemove?: () => void;
  readonly onSelect?: () => void;
  readonly isSelected?: boolean;
}

export interface StoryboardReferencesPanelProps {
  readonly references: readonly StoryboardWorkspaceReference[];
  readonly actions?: ReactNode;
}

/** Scene-pipeline commands a storyboard run exposes to its shot editor. */
interface StoryboardRunSceneActions {
  readonly attachSceneSource: (assetId: string | null) => Promise<void>;
  readonly cancelScenes: () => Promise<void>;
  readonly executeScenes: () => Promise<void>;
  readonly quoteScenes: (
    input: Omit<QuoteBrandRemixScenes, 'expectedRevision'>,
  ) => Promise<void>;
  readonly resumeScenes: () => Promise<void>;
  readonly saveScenes: (edits: BrandRemixDraftEdits) => Promise<void>;
}

export interface StoryboardRunScenesProps {
  readonly actions: StoryboardRunSceneActions;
  readonly isWorking: boolean;
  readonly run: BrandRemixRunView;
}

/** The paused Meta draft action with the category question Meta requires. */
export interface StoryboardPausedMetaDraftProps {
  isWorking: boolean;
  onPrepare?: (specialAdCategories: MetaSpecialAdCategory[]) => void;
}

export interface StoryboardRunPanelProps {
  readonly error: string | null;
  readonly isWorking: boolean;
  readonly onPreparePaidDraft?: (
    specialAdCategories: MetaSpecialAdCategory[],
  ) => void;
  readonly onReview: (variantIds: string[]) => void;
  readonly onVary: () => void;
  readonly run: BrandRemixRunView;
  readonly sceneActions?: StoryboardRunSceneActions;
}

export interface StoryboardRunRecipeProps {
  readonly isWorking: boolean;
  readonly onGenerate: (recipe: StoryboardRunRecipe) => void;
  readonly run: BrandRemixRunView;
}

interface StoryboardSelectOption extends StoryboardRunSelectOption {
  readonly isDisabled?: boolean;
}

export interface StoryboardSelectProps {
  readonly ariaLabel: string;
  readonly isDisabled?: boolean;
  readonly onChange: (value: string | undefined) => void;
  readonly options: ReadonlyArray<StoryboardSelectOption>;
  readonly placeholder: string;
  readonly value: string | undefined;
}

export interface StoryboardRunPageProps {
  readonly runId: string;
}

interface StoryboardAnimaticShot {
  readonly id: string;
  readonly ordinal: number;
  readonly durationSeconds: number | null;
  readonly stillUrl?: string;
  readonly dialogue?: string;
}

export interface StoryboardAnimaticProps {
  readonly scope: string;
  readonly shots: readonly StoryboardAnimaticShot[];
}

export interface StoryboardPreviewPanelProps {
  /** The animatic for shot-based plans; slideshow and long-form plans have none. */
  readonly animatic?: StoryboardAnimaticProps;
  /** The assembled video once every shot has rendered. */
  readonly finalVideoUrl?: string;
}

export interface StoryboardSaveSnapshot<T> {
  readonly revision: number;
  readonly value: T;
}

export interface StoryboardAutosaveOptions<T> {
  readonly scope: string;
  readonly initial: StoryboardSaveSnapshot<T>;
  readonly binding?: StoryboardAutosaveBinding<T>;
  readonly save: (
    snapshot: StoryboardSaveSnapshot<T>,
    signal: AbortSignal,
  ) => Promise<StoryboardSaveSnapshot<T>>;
}

export interface StoryboardEditorSeedInput {
  readonly isReady: boolean;
  readonly shotIds: readonly string[];
  readonly videos: Readonly<
    Record<string, { readonly state: string; readonly assetId?: string }>
  >;
  readonly assembly?: { readonly state: string; readonly assetId?: string };
}

export interface StoryboardRuntimeRailProps {
  readonly budgetSeconds: number | null;
  /** Shown beside the shot count, for example `9:16`. */
  readonly formatLabel?: string;
  readonly shots: readonly Pick<
    StoryboardAnimaticShot,
    'id' | 'ordinal' | 'durationSeconds'
  >[];
  readonly selectedShotId?: string;
  readonly onSelectShot: (shotId: string) => void;
}

export interface StoryboardSaveIndicatorProps {
  readonly status: 'saved' | 'saving' | 'failed' | 'dirty';
  readonly error?: string;
  readonly onRetry: () => void;
}

export type StoryboardEditablePlan = NonNullable<
  StoryboardRun['config']['plan']
>;

export interface StoryboardPlanEditorHandle {
  flush: () => Promise<StoryboardSaveSnapshot<StoryboardEditablePlan>>;
}

export interface StoryboardCharacterReplaceProps {
  readonly brandId: string;
  readonly runId: string;
  readonly shotId: string;
  readonly isDisabled?: boolean;
  readonly saved?: StoryboardCharacterReplacement;
}

export interface StoryboardPlanEditorProps {
  readonly ref?: Ref<StoryboardPlanEditorHandle>;
  readonly run: StoryboardRun;
  /** Page actions that sit before the primary Approve action in the sub-topbar. */
  readonly actions?: ReactNode;
  /** Sticky prompt bar rendered under the board. */
  readonly composer?: ReactNode;
  readonly draft?: StoryboardAutosaveBinding<StoryboardEditablePlan>;
  /** A plan is being drafted: the board shows a skeleton and edits pause. */
  readonly isDrafting?: boolean;
  /** Banners above the board: navigation, storage and conflict notices. */
  readonly notices?: ReactNode;
  /** Drafts the plan from the saved brief, offered by the empty board. */
  readonly onDraftFromBrief?: () => void;
  /**
   * The page's docked preview pane. When set, the editor renders the animatic
   * and final video there and keeps the inline animatic for narrower screens.
   */
  readonly previewTarget?: HTMLElement | null;
  /** The saved brief, shown read-only under Details once shots exist. */
  readonly sourceBrief?: string;
  readonly transport?: StoryboardDraftTransport;
  readonly isSourceSaving?: boolean;
  readonly onSaveStatusChange?: (
    status: StoryboardSaveIndicatorProps['status'],
  ) => void;
  readonly saveSource?: (
    revision: number,
    source: StoryboardSourceSelector,
  ) => Promise<StoryboardRun>;
  readonly capabilities?: StoryboardRunCapabilities;
  readonly capabilityError?: string;
  readonly refreshCapabilities?: () => void;
  readonly savePlan: (
    revision: number,
    plan: StoryboardEditablePlan,
    signal: AbortSignal,
    capabilityVersion?: string,
  ) => Promise<StoryboardRun>;
  readonly resetPlan: (revision: number) => Promise<StoryboardRun>;
  /** Reverse engineers a Library video or image into shots (#10578). */
  readonly reversePlan?: (
    revision: number,
    assetId: string,
  ) => Promise<StoryboardRun>;
  readonly approvePlan: (revision: number) => Promise<StoryboardRun>;
  /** Prices sketch stills for the shots, or for every shot that needs one. */
  readonly quoteStills?: (
    revision: number,
    shotIds?: readonly string[],
  ) => Promise<StoryboardStillQuote>;
  /** Accepts a quote; the shots show `generating` until each still lands. */
  readonly generateStills?: (
    quote: StoryboardStillQuote,
  ) => Promise<StoryboardRun>;
  readonly longForm?: StoryboardLongFormActions;
  readonly slideshow?: StoryboardSlideshowActions;
  readonly renders?: StoryboardShotRenderActions;
  readonly assets?: StoryboardAssetBibleActions;
}

/** One asset bible generation call, before it is priced. */
export type StoryboardAssetBibleRequest = Omit<
  QuoteStoryboardAssets,
  'expectedRevision'
>;

/** The paid asset bible images (#9616), each call priced before it starts. */
interface StoryboardAssetBibleActions {
  readonly quote: (
    revision: number,
    request: StoryboardAssetBibleRequest,
  ) => Promise<StoryboardAssetQuote>;
  /** Accepts a quote; the run polls until every image lands. */
  readonly start: (
    request: StoryboardAssetBibleRequest,
    quote: StoryboardAssetQuote,
  ) => Promise<StoryboardRun>;
}

export interface StoryboardAssetBibleProps {
  readonly plan: StoryboardEditablePlan;
  readonly generations?: readonly StoryboardAssetGeneration[];
  /** Thumbnail URLs of the entries' images, by asset id. */
  readonly imageUrls: Readonly<Record<string, string | undefined>>;
  readonly isDisabled: boolean;
  /** Generation needs the paid actions; without them entries are edit-only. */
  readonly canGenerate: boolean;
  readonly onChange: (assetBible: StoryboardAssetEntry[]) => void;
  /** Picks Library images as an entry's photos or reference stills. */
  readonly onAddSources: (entryId: string) => void;
  readonly onGenerate: (request: StoryboardAssetBibleRequest) => void;
}

/** The paid draft and final video render of each approved shot (#9618). */
interface StoryboardShotRenderActions {
  readonly quote: (
    revision: number,
    stage: StoryboardShotRenderStage,
    shotIds?: readonly string[],
  ) => Promise<StoryboardShotRenderQuote>;
  /** Accepts a quote; the run polls until every started render lands. */
  readonly start: (quote: StoryboardShotRenderQuote) => Promise<StoryboardRun>;
}

export interface StoryboardShotDirectionProps {
  readonly plan: StoryboardEditablePlan;
  readonly shot: StoryboardShot;
  /** The storyboard's video model; the prompt compiles for its limits. */
  readonly model?: Pick<
    StoryboardVideoModelCapability,
    'label' | 'maxReferences' | 'hasAudio'
  >;
  /** Thumbnail URLs of the shot's role references, by asset id. */
  readonly referenceUrls: Readonly<Record<string, string | undefined>>;
  readonly isDisabled: boolean;
  readonly onPatch: (patch: Partial<StoryboardShot>) => void;
  /** Picks images from the Library and gives them this role. */
  readonly onAddReference: (role: StoryboardReferenceRole) => void;
}

export interface StoryboardShotRendersProps {
  readonly ordinal: number;
  readonly draft?: StoryboardShotRender;
  readonly final?: StoryboardShotRender;
  /** Playable URLs of the rendered clips, by asset id. */
  readonly videoUrls: Readonly<Record<string, string | undefined>>;
  readonly isDisabled: boolean;
  readonly onRender: (stage: StoryboardShotRenderStage) => void;
}

/** The slideshow step that follows approval (#8896). */
export interface StoryboardSlideshowActions {
  /** Makes one draft post from the approved slides; nothing is scheduled. */
  readonly createPost: (revision: number) => Promise<StoryboardSlideshowPost>;
}

/** The paid long-form steps (#8218), each priced before it starts. */
export interface StoryboardLongFormActions {
  /** Cutaway stills were started and some have not landed yet. */
  readonly isDrawingCutaways: boolean;
  readonly quoteCutaways: (
    revision: number,
    cutawayIds?: readonly string[],
  ) => Promise<StoryboardStillQuote>;
  readonly generateCutaways: (
    quote: StoryboardStillQuote,
  ) => Promise<StoryboardRun>;
  readonly quotePresenter: (
    track: StoryboardPresenterTrack,
  ) => Promise<StoryboardARollQuote>;
  readonly renderPresenter: (
    track: StoryboardPresenterTrack,
    quote: StoryboardARollQuote,
  ) => Promise<StoryboardRun>;
  /** Everything the video still costs at this revision; charges nothing. */
  readonly estimateLongForm: (
    revision: number,
    signal?: AbortSignal,
  ) => Promise<StoryboardLongFormEstimate>;
  /** Copies the storyboard with its script in another language; returns the copy. */
  readonly translateLongForm: (
    revision: number,
    language: ContentLanguage,
  ) => Promise<StoryboardRun>;
  /** Opens the animatic or the finished edit as an Editor project. */
  readonly assembleLongForm: (
    track: StoryboardPresenterTrack,
  ) => Promise<StoryboardLongFormAssembly>;
}

export interface StoryboardLongFormBoardProps {
  readonly run: StoryboardRun;
  readonly segments: readonly StoryboardSegment[];
  readonly isApproved: boolean;
  readonly isDisabled: boolean;
  readonly cutawayStills: Readonly<Record<string, string | undefined>>;
  readonly onPatchSegment: (
    segmentId: string,
    patch: Partial<Pick<StoryboardSegment, 'narration' | 'sectionLabel'>>,
  ) => void;
  readonly onPatchCutaway: (
    cutawayId: string,
    patch: Partial<Pick<StoryboardCutaway, 'brief'>>,
  ) => void;
  /** Saves pending edits, then runs a step against the saved revision. */
  readonly onPerform: (action: (revision: number) => Promise<unknown>) => void;
  readonly actions?: StoryboardLongFormActions;
}

export type StoryboardDraftPageProps = Pick<
  StoryboardPlanEditorProps,
  | 'run'
  | 'transport'
  | 'saveSource'
  | 'savePlan'
  | 'resetPlan'
  | 'reversePlan'
  | 'approvePlan'
  | 'capabilities'
  | 'capabilityError'
  | 'refreshCapabilities'
  | 'quoteStills'
  | 'generateStills'
  | 'longForm'
  | 'slideshow'
  | 'renders'
  | 'assets'
> & {
  /** Drafts the plan from the brief, or revises it when `instruction` is set. */
  readonly draftPlan: (instruction?: string) => Promise<StoryboardRun>;
};

export interface StoryboardPromptPrefill {
  readonly content: string;
  readonly nonce: number;
}

export interface StoryboardPromptBarProps {
  readonly error?: string;
  readonly hasShots: boolean;
  readonly isDisabled: boolean;
  /** Slideshow plans talk about slides, not shots. */
  readonly isSlideshow?: boolean;
  readonly onRetry: () => void;
  /** Handles the request; failures are reported back through `error`. */
  readonly onSubmit: (text: string) => void | Promise<void>;
  /** Fills the composer and focuses it, without sending, on each new `nonce`. */
  readonly prefill?: StoryboardPromptPrefill;
  /** `pane` sits in flow at the foot of the agent column instead of the page. */
  readonly variant?: 'page' | 'pane';
}

/** One brief or change request to the storyboard agent and how it went. */
export interface StoryboardAgentRequest {
  readonly id: string;
  readonly kind: 'brief' | 'change';
  readonly state: 'done' | 'failed' | 'working';
  readonly text: string;
}

export interface StoryboardAgentThreadProps
  extends Omit<StoryboardPromptBarProps, 'prefill' | 'variant'> {
  /** The source is a brief on a plan that is not in production yet. */
  readonly canCompose: boolean;
  readonly requests: readonly StoryboardAgentRequest[];
}

interface StoryboardShotCardStill {
  readonly url: string;
  readonly title: string;
  readonly width?: number;
  readonly height?: number;
}

export interface StoryboardShotCardProps {
  readonly brandId: string;
  readonly cast: readonly StoryboardCastMember[];
  readonly characterReplacement?: StoryboardCharacterReplacement;
  readonly endSeconds: number;
  readonly format: StoryboardEditablePlan['format'];
  readonly index: number;
  readonly isDisabled: boolean;
  readonly isSelected: boolean;
  readonly isTimingDisabled: boolean;
  readonly onChangeDuration: (seconds: number) => void;
  readonly onDelete: () => void;
  /** Quotes, then generates, this shot's sketch still. */
  readonly onGenerateStill?: () => void;
  readonly onMove: (offset: -1 | 1) => void;
  readonly onPatch: (patch: Partial<StoryboardShot>) => void;
  readonly runId: string;
  readonly shot: StoryboardShot;
  readonly shotCount: number;
  readonly startSeconds: number;
  readonly still?: StoryboardShotCardStill;
  readonly supportedDurations: readonly number[];
  /** Cuts, sound effects, reference roles and the compiled video prompt. */
  readonly direction?: ReactNode;
  /** The shot's draft and final video, once the storyboard is approved. */
  readonly renders?: ReactNode;
}

export interface StoryboardShotJointProps {
  readonly canAddShot: boolean;
  readonly index: number;
  readonly interpolationAvailable: boolean;
  readonly isDisabled: boolean;
  readonly onAddShot: () => void;
  readonly onChangeTransition: (
    transition: StoryboardShot['transition'],
  ) => void;
  readonly transition: StoryboardShot['transition'];
}

interface StoryboardInspectorShot {
  readonly durationSeconds: number | null;
  readonly id: string;
  readonly isStillFresh: boolean;
  readonly name: string;
  readonly ordinal: number;
  readonly stillFreshness: StoryboardShot['stillFreshness'];
  readonly stillUrl?: string;
}

export interface StoryboardInspectorProps {
  /** The asset bible tab (#9616); left out where a plan has none to build. */
  readonly assets?: ReactNode;
  readonly assetCount?: number;
  readonly cast: ReactNode;
  readonly castCount: number;
  readonly details: ReactNode;
  /** Quotes, then generates, every missing, stale or failed still. */
  readonly onGenerateMissingStills?: () => void;
  readonly isStillActionDisabled?: boolean;
  /** Shots with an action whose still is missing, stale or failed. */
  readonly missingStillCount?: number;
  readonly onSelectShot: (shotId: string) => void;
  readonly references: ReactNode;
  readonly referenceCount: number;
  readonly selectedShotId?: string;
  readonly shots: readonly StoryboardInspectorShot[];
  readonly totalSeconds: number;
  /** Slides have no duration: hide the seconds. */
  readonly isSlideshow?: boolean;
}

export interface StoryboardDetailsPanelProps {
  readonly isDisabled: boolean;
  /** Slides have no model, format choice or runtime: those fields are hidden. */
  readonly isSlideshow?: boolean;
  readonly isTimingDisabled: boolean;
  readonly modelCapabilities?: StoryboardRunCapabilities;
  readonly onChange: (next: StoryboardEditablePlan) => void;
  readonly onChangeModel: (key: string | undefined) => void;
  readonly plan: StoryboardEditablePlan;
  readonly sourceBrief?: string;
  readonly supportedFormats: readonly string[];
}

export interface StoryboardCastPanelProps {
  readonly brandId: string;
  readonly isDisabled: boolean;
  readonly onChange: (next: StoryboardEditablePlan) => void;
  readonly plan: StoryboardEditablePlan;
  readonly voiceError?: string;
  readonly voiceStatus: 'loading' | 'loaded' | 'failed';
  readonly voices: readonly IIngredient[];
  readonly onRetryVoices: () => void;
}

export type StoryboardListRun = StoryboardRunSummary | BrandRemixRunSummary;

export interface StoryboardDraftValue {
  plan: StoryboardEditablePlan;
  source: StoryboardSourceSelector;
}
export interface StoryboardDraftScope {
  server: string;
  userId: string;
  organizationId: string;
  brandId: string;
  runId: string;
}
export interface StoryboardDraftConflict {
  path: string;
  label: string;
  local: unknown;
  remote: unknown;
}
export interface StoryboardDraftTransport {
  scope: StoryboardDraftScope;
  canDispatch: () => Promise<boolean>;
  read: () => Promise<StoryboardRun>;
  write: (
    channel: 'plan' | 'source',
    revision: number,
    value: StoryboardDraftValue,
  ) => Promise<StoryboardRun>;
}
export interface StoryboardAutosaveBinding<T> {
  scope: string;
  value: T;
  revision: number;
  status: StoryboardSaveIndicatorProps['status'];
  error?: string;
  canUndo: boolean;
  edit: (update: T | ((value: T) => T)) => void;
  flush: () => Promise<StoryboardSaveSnapshot<T>>;
  undo: () => Promise<StoryboardSaveSnapshot<T>>;
}

export interface StoryboardConflictReviewProps {
  conflicts: StoryboardDraftConflict[];
  choices: Record<string, 'local' | 'remote'>;
  choose: (path: string, choice: 'local' | 'remote') => void;
  resolve: () => Promise<void>;
}
export interface StoryboardCreationIntent {
  clientRequestId: string;
  uncertain?: boolean;
  owner: symbol;
  epoch: number;
  pending?: Promise<string>;
}

export interface StoryboardDraftFieldMerge {
  value: unknown;
  base: unknown;
}

export interface StoryboardSlideshowBoardProps {
  readonly slides: readonly StoryboardShot[];
  readonly format: StoryboardEditablePlan['format'];
  readonly isApproved: boolean;
  readonly isDisabled: boolean;
  /** The saved image of each slide, by asset id. */
  readonly slideImages: Readonly<Record<string, string | undefined>>;
  readonly onPatchSlide: (
    slideId: string,
    patch: Partial<Pick<StoryboardShot, 'action' | 'sectionLabel'>>,
  ) => void;
  readonly onMoveSlide: (slideId: string, offset: -1 | 1) => void;
  readonly onRemoveSlide: (slideId: string) => void;
  readonly onAddSlide: () => void;
  /** Prices and draws the slide images; no ids draws every slide that needs one. */
  readonly onDrawImages: (slideIds?: readonly string[]) => void;
  /** Saves pending edits, then runs a step against the saved revision. */
  readonly onPerform: (action: (revision: number) => Promise<unknown>) => void;
  readonly actions?: StoryboardSlideshowActions;
}
