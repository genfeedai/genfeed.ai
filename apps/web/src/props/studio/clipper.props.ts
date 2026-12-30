import type { AvatarRenderQuality } from '@genfeedai/contracts/constants';
import type {
  ClipperDraftSourceKind,
  ClipperLibraryLinkStatus,
  ClipperReadinessContract,
  ClipperReadyAction,
  ClipperReferenceFrameSet,
  ClipperResultMode,
  ClipperResultStatus,
  ClipperSourceContract,
  ClipRawCutFramingContract,
  ClipRawCutMediaValidationContract,
  HookClipApprovalStatus,
  IBrand,
  IOrganizationSetting,
} from '@genfeedai/contracts/interfaces';
import type { ClipperApiClient } from '@/props/studio/clipper-api.props';

export type AvatarProvider = 'argil' | 'genfeedai' | 'heygen';

export type ClipStatus = ClipperResultStatus;

type ClipperReadiness = ClipperReadinessContract;

export type { ClipperLibraryLinkStatus, ClipperReadyAction, ClipperResultMode };

export type ClipperStep = 'input' | 'review' | 'progress';

export type ClipperDraftSaveState = 'idle' | 'saving' | 'saved' | 'error';

export interface ClipperProjectSummary {
  updatedAt?: string;
  brandId?: string;
  createdAt?: string;
  failedClipCount: number;
  id: string;
  isDraft: boolean;
  mode?: ClipperResultMode;
  framing?: ClipRawCutFramingContract;
  mediaValidation?: ClipRawCutMediaValidationContract;
  name: string;
  pendingClipCount: number;
  progress: number;
  readyClipCount: number;
  sourceVideoUrl?: string;
  status: string;
}

export interface ProviderOption {
  value: AvatarProvider;
  label: string;
  description: string;
  disabled: boolean;
}

export interface IHighlight {
  id: string;
  start_time: number;
  end_time: number;
  title: string;
  summary: string;
  /** What was said in the window; the avatar speaks this. */
  script?: string;
  virality_score: number;
  tags: string[];
  clip_type: string;
}

export interface ClipperResult {
  id: string;
  title: string;
  summary: string;
  viralityScore: number;
  status: ClipStatus;
  readiness?: ClipperReadiness;
  readyActions?: ClipperReadyAction[];
  terminalAt?: string | null;
  videoUrl?: string;
  captionedVideoUrl?: string;
  clipType?: string;
  ingredientId?: string | null;
  libraryLinkStatus?: ClipperLibraryLinkStatus;
  libraryLinkError?: string | null;
  /** ISO time the retention sweep deleted the file; it can no longer play. */
  storageExpiredAt?: string;
  /** A member deleted the clip from the Library; restoring it brings it back. */
  isDeletedFromLibrary?: boolean;
  mediaValidation?: ClipRawCutMediaValidationContract;
  mode?: ClipperResultMode;
  duration: number;
  startTime: number;
  endTime: number;
  tags: string[];
}

export interface ProjectState {
  projectId: string;
  name?: string;
  sourceVideoUrl?: string;
  transcriptText?: string;
  status: string;
  /** Creator-readable reason a failed project stopped. */
  error?: string | null;
  highlights: IHighlight[];
  clips: ClipperResult[];
  estimatedClips?: number;
  mode: ClipperResultMode;
  referenceFrames?: ClipperReferenceFrameSet;
  source?: ClipperSourceContract;
  hookApproval?: HookClipApprovalStatus;
}

export interface ViralityBadgeProps {
  score: number;
}

/** `auto` sends no quality, so the render takes the best tier the look supports. */
export type ClipperAvatarQualityChoice = 'auto' | AvatarRenderQuality;

export interface ClipperAvatarQualitySelectProps {
  onQualityChange: (quality: ClipperAvatarQualityChoice) => void;
  quality: ClipperAvatarQualityChoice;
}

export interface ClipperModeSelectorProps {
  mode: ClipperResultMode;
  onModeChange: (mode: ClipperResultMode) => void;
}

export interface ClipperReferenceFrameSelectorProps {
  error: string | null;
  onRetry: () => void;
  onSelect: (candidateId: string) => void;
  pendingCandidateId: string | null;
  referenceFrames?: ClipperReferenceFrameSet;
}

export interface ClipperSourcePreviewProps {
  name?: string;
  sourceVideoUrl?: string;
  transcriptText?: string;
  source?: ClipperSourceContract;
}

export interface ClipperInputFormProps {
  sourceOnly?: boolean;
  draftFilename?: string;
  draftSaveState: ClipperDraftSaveState;
  error: string | null;
  generationMode: ClipperResultMode;
  isSubmitting: boolean;
  maxClips: number;
  minViralityScore: number;
  onAnalyze: () => void;
  onCancel?: () => void;
  onModeChange: (mode: ClipperResultMode) => void;
  onStartQuick: () => void;
  onSetMaxClips: (value: number) => void;
  onSetMinViralityScore: (value: number) => void;
  onSetYoutubeUrl: (value: string) => void;
  onSetSourceFile: (file: File | null) => void;
  onSetSourceKind: (kind: ClipperDraftSourceKind) => void;
  quickStartHint: string;
  sourceFile: File | null;
  sourceKind: ClipperDraftSourceKind;
  uploadProgress: number;
  youtubeUrl: string;
}

export interface ClipperProjectListProps {
  isLoading: boolean;
  projects: ClipperProjectSummary[];
  onRename?: (id: string, name: string) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
}

export interface ClipperWorkspaceProps {
  projectId?: string;
}

export interface RewriteState {
  isRewriting: boolean;
  hasBeenRewritten: boolean;
  platform: string;
  tone: string;
  rewriteError: string | null;
}

export type RewriteAction =
  | { type: 'START_REWRITE' }
  | { type: 'REWRITE_SUCCESS' }
  | { type: 'REWRITE_ERROR'; error: string }
  | { type: 'RESTORE' }
  | { type: 'SET_PLATFORM'; platform: string }
  | { type: 'SET_TONE'; tone: string };

export interface ClipperResultCardProps {
  clip: ClipperResult;
  clipsService: ClipperApiClient;
  mode?: ClipperResultMode;
  projectId: string;
}

export interface ClipperProgressViewProps {
  clipsService: ClipperApiClient;
  error: string | null;
  isSubmitting: boolean;
  onRetryFailedClips: () => void;
  onRetrySource: () => void;
  onUploadInstead: (file: File) => void;
  project: ProjectState;
  selectedCount: number;
  uploadProgress: number;
}

export interface ClipperSourceFailureActionsProps {
  error: string | null;
  isSubmitting: boolean;
  mode: ProjectState['mode'];
  onRetrySource: () => void;
  onUploadInstead: (file: File) => void;
  source: NonNullable<ProjectState['source']>;
  uploadProgress: number;
}

export interface HighlightReviewCardProps {
  highlight: IHighlight;
  selected: boolean;
  onToggle: () => void;
  onTitleEdit: (text: string) => void;
  onScriptEdit: (text: string) => void;
  projectId?: string;
  clipsService?: ClipperApiClient;
}

export type StudioClipperIdentityField = 'avatar' | 'voice';

type StudioClipperIdentitySource =
  | 'brand'
  | 'explicit'
  | 'missing'
  | 'organization';

export interface StudioClipperIdentityDefaults {
  avatarId?: string;
  avatarProvider: AvatarProvider;
  isComplete: boolean;
  missing: StudioClipperIdentityField[];
  source: StudioClipperIdentitySource;
  voiceId?: string;
}

export interface StudioClipperIdentityContext {
  selectedBrand?: Pick<IBrand, 'agentConfig'> | null;
  settings?: Pick<
    IOrganizationSetting,
    | 'defaultVoiceId'
    | 'defaultVoiceProvider'
    | 'defaultVoiceRef'
    | 'defaultAvatarRef'
  > | null;
}

/** Imports a library video into a new Clipper project, then opens it. */
export interface ClipperIngredientImportProps {
  videoId: string;
}
