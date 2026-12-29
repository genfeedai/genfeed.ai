import type { OnboardingBrandInterviewField } from '@genfeedai/contracts/constants';
import type {
  BrandInterviewAnswerValue,
  IOnboardingCampaignImage,
  IOnboardingDraftContext,
  IOnboardingFirstDraft,
  IOnboardingFirstDraftsResult,
  IOnboardingScanResult,
  IPost,
  OnboardingDraftPlatform,
  SignupPrefillSummary,
} from '@genfeedai/contracts/interfaces';
import type { ReactNode } from 'react';
import type {
  PlanChoice,
  PlanChoiceOption,
} from '@/features/onboarding/props/plan-choice.props';
import type {
  OnboardingAnalyticsAnswer,
  OnboardingAnalyticsAnswerOutcome,
} from '@/lib/analytics';

/**
 * The onboarding steps map onto these phases: `url` and `context` are "Your
 * brand"; `trial` is "Start your trial"; `working` and `review` are "Your first
 * posts"; then `channels` and `publish`.
 */
export type FirstDraftsPhase =
  | 'url'
  | 'working'
  | 'review'
  | 'context'
  | 'interview'
  | 'trial'
  | 'channels'
  | 'publish';

/**
 * The steps in the top bar. `trial` shows only to an organization that never
 * paid.
 */
export type FirstDraftsStepId =
  | 'brand'
  | 'trial'
  | 'posts'
  | 'channels'
  | 'publish';

/** How the member came back from Stripe Checkout, if they did. */
export type FirstDraftsCheckout = 'success' | 'cancelled';

/** The member's own answer to "would you post this?" for one draft. */
export type FirstDraftVerdict = 'up' | 'down';
export type FirstDraftsWorkingStep = 'scanning' | 'drafting';
export type FirstDraftsError =
  | 'generate'
  | 'continue'
  | 'recovery'
  | 'feedback'
  | 'invalidUrl'
  | 'mediaRetry'
  | 'rewrite'
  | 'replay'
  | 'payment';

export interface ResolveStepsOptions {
  hasTrial: boolean;
  savedPhase: FirstDraftsPhase;
  workingStep: FirstDraftsWorkingStep;
}

/** What the scan or the member's own answers say the brand sells, and to whom. */
export interface FirstDraftsUnderstood {
  audience?: string;
  offer?: string;
}

export interface FirstDraftsState {
  canRetry: boolean;
  checkout: FirstDraftsCheckout | null;
  /** The brand link or answers are in, so the trial step can open. */
  hasBrandInput: boolean;
  isInterview: boolean;
  interviewAnswers: Record<string, BrandInterviewAnswerValue>;
  onInterviewComplete: (
    answers: Record<string, BrandInterviewAnswerValue>,
  ) => void;
  /** An organization that never paid starts with its first payment, not a Skip. */
  isPaid: boolean;
  /** The payment went through and the credits have not shown in the wallet yet. */
  isPaymentPending: boolean;
  /** The brand link is being read in the background. */
  isScanning: boolean;
  /** Resolves once the brand link has been read; false when it could not be. */
  waitForScan: () => Promise<boolean>;
  /** A missing campaign image can be generated again for this run. */
  canRetryMedia: boolean;
  /** A post can be written again: not while the run is working, and never in a replay. */
  canRewrite: boolean;
  /** Rewrites left per channel for this run. */
  draftRewritesRemaining: Readonly<Record<OnboardingDraftPlatform, number>>;
  error: FirstDraftsError | null;
  isContinuing: boolean;
  isReady: boolean;
  /** A finished member walks the flow again; nothing is generated or reported. */
  isReplay: boolean;
  /** The member, organization and brand this state belongs to. */
  scope: string;
  isRestoring: boolean;
  isGenerating: boolean;
  /** The channel whose post is being written again, if any. */
  rewritingPlatform: OnboardingDraftPlatform | null;
  savingPostIds: readonly string[];
  isScanFailed: boolean;
  /** The posts the member did not reject. */
  keptDrafts: IOnboardingFirstDraft[];
  /** Drafting rounds allowed for this run, the first included. */
  maxRounds: number;
  phase: FirstDraftsPhase;
  /** The steps this member sees, in order. */
  stepIds: readonly FirstDraftsStepId[];
  result: IOnboardingFirstDraftsResult | null;
  round: number;
  scan: IOnboardingScanResult | null;
  /** The tone line read by the scan, kept across Stripe Checkout for the review kit. */
  scannedTone: string | null;
  understood: FirstDraftsUnderstood | null;
  url: string;
  verdicts: Readonly<Record<string, FirstDraftVerdict>>;
  workingStep: FirstDraftsWorkingStep;
  onRetryMedia: () => void;
  /** Starts the first posts again after a payment that did not start them. */
  onRetryStart: () => void;
  onRewrite: (platform: OnboardingDraftPlatform) => void;
  onBack: () => void;
  /** Leaves onboarding from the top bar's Skip onboarding. */
  onContinue: () => void;
  onCancelRedo: () => void;
  onNotRight: () => void;
  /** Moves to the next step, or leaves onboarding from the last one. */
  onAdvance: () => void;
  /** The same move, for a step left without doing it. */
  onSkipStep: () => void;
  onVerdict: (
    draft: IOnboardingFirstDraft,
    verdict: FirstDraftVerdict | null,
  ) => void;
  onSkipLink: () => void;
  onStart: (link?: string) => void;
  onSubmitContext: (context: IOnboardingDraftContext) => void;
  onUrlChange: (value: string) => void;
}

export interface FirstDraftsContextFormProps {
  audienceSuggestions: readonly string[];
  hasError: boolean;
  /** What the form starts with when it asks for a redo of drafts that already exist. */
  initial?: FirstDraftsUnderstood;
  isScanFailed: boolean;
  isWebsiteMissing: boolean;
  offerSuggestions: readonly string[];
  /** Set when the member can go back to the drafts they already have. */
  onCancel?: () => void;
  onSubmit: (context: IOnboardingDraftContext) => void;
}

export interface FirstDraftsUnderstoodLineProps {
  canRedo: boolean;
  isBusy: boolean;
  maxRounds: number;
  onNotRight: () => void;
  round: number;
  understood: FirstDraftsUnderstood | null;
}

export interface FirstDraftCardProps {
  draft: IOnboardingFirstDraft;
  /** This platform's own images, in slide order. Empty for runs saved before campaign images. */
  images: readonly IOnboardingCampaignImage[];
  /** The master campaign image, shown when the platform has no image of its own. */
  masterUrl: string | null;
  brandName?: string;
  avatarUrl?: string;
  isSaving?: boolean;
  /** Set while the missing images are being generated. */
  isMediaGenerating?: boolean;
  /** Offered only when the draft's images are missing and a retry is left. */
  onRetryMedia?: () => void;
  /** Rewrites left for this post's channel; "Write another" shows once the post is rejected. */
  rewritesRemaining?: number;
  /** Set while this post is being written again. */
  isRewriting?: boolean;
  /** Set while any post is being written, so only one rewrite runs at a time. */
  isRewriteBusy?: boolean;
  onRewrite?: (platform: OnboardingDraftPlatform) => void;
  onVerdict: (
    draft: IOnboardingFirstDraft,
    verdict: FirstDraftVerdict | null,
  ) => void;
  verdict?: FirstDraftVerdict;
}

export interface FirstDraftMissingCardProps {
  isBusy: boolean;
  isRewriting: boolean;
  onRewrite: (platform: OnboardingDraftPlatform) => void;
  platform: OnboardingDraftPlatform;
  rewritesRemaining: number;
}

export interface FirstDraftsPostSlotProps {
  avatarUrl?: string;
  brandName: string;
  label: string;
  platform: OnboardingDraftPlatform;
  /** The slot at its full size, on the posts step, rather than the compact one beside the tiles. */
  isFull?: boolean;
}

export interface ConnectPlatformsProps {
  brandId: string;
  /** Called with how many of the four channels hold an account once they load. */
  onConnectedChange?: (count: number) => void;
  /** App path the provider returns to once the account is connected. */
  returnTo: string;
}

export interface FirstDraftsBrandKitCardProps {
  brandName: string;
  /** The page the kit was read from; left out where the saved brand is shown. */
  link?: string;
  summary: SignupPrefillSummary;
  /** The tone line, shown once the voice read is paid for. */
  tone?: string;
}

/** The step after the first question, for the answers that need one. */
export type OnboardingStartEntry = 'account' | 'website';

export interface OnboardingFirstQuestionProps {
  brandId: string;
  /** Null while the question itself is on screen. */
  entry: OnboardingStartEntry | null;
  error: ReactNode;
  isBusy: boolean;
  /** The address found for this member, if any. */
  link: string;
  onAnswer: (
    answer: OnboardingAnalyticsAnswer,
    outcome?: OnboardingAnalyticsAnswerOutcome,
  ) => void;
  onXHandle: (handle: string) => void;
  submitLabel: string;
  /** The field for a website address. */
  websiteField: ReactNode;
}

export type OnboardingAccountAnswerProps = Pick<
  OnboardingFirstQuestionProps,
  'brandId' | 'isBusy' | 'onAnswer' | 'onXHandle' | 'submitLabel'
>;

export interface OnboardingStartOptionProps {
  description: string;
  icon: ReactNode;
  isDisabled?: boolean;
  onClick: () => void;
  testId: string;
  title: string;
}

export interface FirstDraftsInterviewProps {
  initialAnswers: Record<string, BrandInterviewAnswerValue>;
  brandId: string;
  /** Called with each question once its answer is saved. */
  onAnswered: (question: OnboardingBrandInterviewField) => void;
  onComplete: (answers: Record<string, BrandInterviewAnswerValue>) => void;
}

export interface OnboardingTopbarProps {
  brandLogoUrl?: string | null;
  brandName: string;
  canEditBrand: boolean;
  hasBrandKit: boolean;
  hasTrial: boolean;
  isContinuing: boolean;
  isPaid: boolean;
  isPaymentPending: boolean;
  isStartingCheckout: boolean;
  onBack: (() => void) | null;
  onOpenBrandEdit: () => void;
  onOpenSkip: () => void;
  organizationLabel?: string;
}

/** Only the Brand Kit fields one save changed. */
export interface OnboardingBrandEdits {
  description?: string;
  label?: string;
}

export interface OnboardingBrandKitTurnProps {
  brandId: string;
  brandName: string;
  canEdit: boolean;
  interviewAnswers: Record<string, BrandInterviewAnswerValue>;
  isEditing: boolean;
  isScanning: boolean;
  link?: string;
  onEditingChange: (isEditing: boolean) => void;
  onRefreshBrand: () => Promise<void> | void;
  onSavedBrandEdit: (edits: OnboardingBrandEdits) => void;
  summary: SignupPrefillSummary;
  tone?: string;
  understood: FirstDraftsUnderstood | null;
}

export interface OnboardingTrialTurnProps {
  checkout: FirstDraftsCheckout | null;
  choice: PlanChoice;
  isPaid: boolean;
  isStartingCheckout: boolean;
  onCheckout: () => void;
  onChoiceChange: (choice: PlanChoice) => void;
  options: readonly PlanChoiceOption[];
  pickedChoice?: PlanChoice;
}

export interface OnboardingComposerProps {
  allowEmptySubmit?: boolean;
  ariaLabel: string;
  inputRequest?:
    | import('@genfeedai/agent/models/agent-chat.model').AgentInputRequest
    | null;
  isBusy: boolean;
  /** Sits in the page instead of docked under a conversation. */
  isInline?: boolean;
  isSubmitDisabled?: boolean;
  maxLength?: number;
  onChange: (value: string) => void;
  onOptionSubmit?: (
    answer: string,
    optionIds?: string[],
  ) => void | Promise<void>;
  onSubmit: (value: string) => void;
  placeholder: string;
  submitLabel: string;
  submitTestId?: string;
  value: string;
}

export interface OnboardingDraftsTurnProps {
  avatarUrl?: string;
  brandName: string;
  canRetry: boolean;
  canRetryMedia: boolean;
  canRewrite: boolean;
  draftRewritesRemaining: Readonly<Record<OnboardingDraftPlatform, number>>;
  hasTrial: boolean;
  isContinuing: boolean;
  isGenerating: boolean;
  isPaymentPending: boolean;
  maxRounds: number;
  onAdvance: () => void;
  onNotRight: () => void;
  onRetryMedia: () => void;
  onRetryStart: () => void;
  onRewrite: (platform: OnboardingDraftPlatform) => void;
  onVerdict: (
    draft: IOnboardingFirstDraft,
    verdict: FirstDraftVerdict | null,
  ) => void;
  phase: FirstDraftsPhase;
  result: IOnboardingFirstDraftsResult | null;
  rewritingPlatform: OnboardingDraftPlatform | null;
  round: number;
  savingPostIds: readonly string[];
  understood: FirstDraftsUnderstood | null;
  verdicts: Readonly<Record<string, FirstDraftVerdict>>;
}

export interface OnboardingChannelsTurnProps {
  brandId: string;
  canContinue: boolean;
  canSkip: boolean;
  isActive: boolean;
  isContinuing: boolean;
  isStartingCheckout: boolean;
  onAdvance: () => void;
  onConnectedChange: (count: number) => void;
}

/** Whether a post is still the member's to send, and how sending it went. */
export type PublishDraftStatus =
  | 'draft'
  | 'publishing'
  | 'published'
  | 'scheduled'
  | 'failed';

/** `several`: the brand has more than one account there and none is chosen. */
export interface PublishDraftChannel {
  credentialId?: string;
  state: 'missing' | 'ready' | 'reconnect' | 'several';
}

interface PublishDraftItem {
  channel: PublishDraftChannel;
  draft: IOnboardingFirstDraft;
  /** Why the last publish or schedule of this post was refused. */
  error?: string;
  post: IPost;
  status: PublishDraftStatus;
}

export interface UsePublishDraftsOptions {
  brandId: string;
  drafts: readonly IOnboardingFirstDraft[];
}

export interface PublishDraftsState {
  busyPostId: string | null;
  hasLoadError: boolean;
  isLoading: boolean;
  items: readonly PublishDraftItem[];
  onReload: () => void;
  send: (postId: string, scheduledAt?: string) => Promise<void>;
}

export interface PublishCardProps {
  imageUrl: string | null;
  isBusy: boolean;
  isConnecting: boolean;
  isDisabled: boolean;
  item: PublishDraftItem;
  onConnect: () => void;
  /** Without a date the post goes out now. */
  onSend: (scheduledAt?: string) => void;
}

export interface OnboardingPublishTurnProps {
  brandId: string;
  drafts: readonly IOnboardingFirstDraft[];
  isContinuing: boolean;
  /** Leaves onboarding; says whether a post was published or scheduled. */
  onFinish: (hasSent: boolean) => void;
  result: IOnboardingFirstDraftsResult;
}
