import type { GenerationType } from '@genfeedai/contracts';
import type { OnboardingBrandInterviewField } from '@genfeedai/contracts/constants';
import type {
  AppRailNavigationEvent,
  AppRailReorderEvent,
} from '@genfeedai/contracts/interfaces/ui/app-rail.interface';
import type { ClaimHandleOutcome } from '@/features/onboarding/props/claim-handle.props';

/**
 * PostHog product-analytics event taxonomy for the studio app.
 *
 * This is the single source of truth for every event Genfeed Cloud emits. Adding
 * a new event means adding a key here plus its property shape in
 * {@link AnalyticsEventProperties}; nothing else in the app may capture an event
 * name that is not declared in this file.
 *
 * Privacy contract: property values are restricted to enum-like identifiers,
 * outcomes, and platform/type slugs. No generated content, prompts, titles, or
 * other free-text user input is ever permitted as a property value (issue #1178,
 * FR8). The types below intentionally do not allow arbitrary string bags so the
 * type-checker enforces that contract at every call site.
 */
export const ANALYTICS_EVENTS = {
  APP_RAIL_NAVIGATED: 'app_rail_navigated',
  APP_RAIL_REORDERED: 'app_rail_reordered',
  AGENT_THREAD_CREATED: 'agent_thread_created',
  BRAND_OS_DRAFT_ACCEPTED: 'brand_os_draft_accepted',
  BRAND_OS_DRAFT_SAVED: 'brand_os_draft_saved',
  BRAND_OS_FIRST_GENERATION: 'brand_os_first_generation',
  CHECKOUT_COMPLETED: 'checkout_completed',
  CHECKOUT_STARTED: 'checkout_started',
  CONTENT_WRITE_BLANK_DRAFT_STARTED: 'content_write_blank_draft_started',
  CONTENT_WRITE_OPENED: 'content_write_opened',
  CONTENT_WRITE_PROMPT_GENERATED: 'content_write_prompt_generated',
  CONVERSATION_SHELL_APPROVAL: 'conversation_shell_approval',
  CONVERSATION_SHELL_ERROR: 'conversation_shell_error',
  CONVERSATION_SHELL_OVERLAY_ABANDONMENT:
    'conversation_shell_overlay_abandonment',
  CONVERSATION_SHELL_PERFORMANCE: 'conversation_shell_performance',
  CONVERSATION_SHELL_RESTORATION_FAILURE:
    'conversation_shell_restoration_failure',
  CONVERSATION_SHELL_SCOPE_CORRECTION: 'conversation_shell_scope_correction',
  CONVERSATION_SHELL_SESSION: 'conversation_shell_session',
  CONVERSATION_SHELL_TRANSITION: 'conversation_shell_transition',
  EXPERT_FIRST_SYSTEM_GENERATED: 'expert_first_system_generated',
  EXPERT_FIRST_SYSTEM_ITEM_REVIEWED: 'expert_first_system_item_reviewed',
  EXPERT_ONBOARDING_STEP: 'expert_onboarding_step',
  FIRST_CREDIT_PURCHASED: 'first_credit_purchase',
  FIRST_SUCCESSFUL_GENERATION: 'first_successful_generation',
  FIRST_SUCCESSFUL_PUBLISH: 'first_successful_publish',
  GENERATION_COMPLETED: 'generation_completed',
  GENERATION_STARTED: 'generation_started',
  HANDLE_CLAIMED: 'handle_claimed',
  NAVIGATION_BLOCKED: 'navigation_blocked',
  ONBOARDING_ANSWER: 'onboarding_answer',
  ONBOARDING_CHECKOUT: 'onboarding_checkout',
  ONBOARDING_COMPLETED: 'onboarding_completed',
  ONBOARDING_QUESTION_ANSWERED: 'onboarding_question_answered',
  ONBOARDING_STEP: 'onboarding_step',
  POST_PUBLISHED: 'post_published',
  PUBLIC_YOUTUBE_CLIPPER_PROJECT_CLAIMED:
    'public_youtube_clipper_project_claimed',
  SIGNUP_COMPLETED: 'signup_completed',
  SIGNUP_STARTED: 'signup_started',
  STUDIO_EDITOR_OPENED: 'studio_editor_opened',
  UI_ACTION_CLICKED: 'ui_action_clicked',
  WORKFLOW_TEMPLATE_OPENED: 'workflow_template_opened',
  WORKFLOW_RUN_COMPLETED: 'workflow_run_completed',
  WORKFLOW_RUN_STARTED: 'workflow_run_started',
} as const;

export type AnalyticsEvent =
  (typeof ANALYTICS_EVENTS)[keyof typeof ANALYTICS_EVENTS];

/** Extra bounded properties the app adds to `$pageview`. */
export interface AnalyticsPageviewProperties {
  /** Product app slug from `resolveAnalyticsApp`, e.g. `clipper` or `agent`. */
  readonly app?: string;
}

/** Terminal outcome of a tracked action. */
export type AnalyticsOutcome = 'failure' | 'success';

/**
 * How a navigation that showed the top progress bar ended: the destination
 * committed, or the transition was replaced or gave up without one.
 */
export type NavigationBlockedOutcome = 'abandoned' | 'committed';

/** Expert Path onboarding steps tracked by the funnel. */
type ExpertOnboardingAnalyticsStep = 'positioning' | 'corpus' | 'first-system';

/** Whether an Expert Path step was finished or deferred to a workspace task. */
type ExpertOnboardingAnalyticsAction = 'completed' | 'skipped';

/** The screens of the single-step onboarding, then its plans page. */
export type OnboardingAnalyticsStep =
  | 'channels'
  | 'context'
  | 'interview'
  | 'plans'
  | 'publish'
  | 'review'
  | 'trial'
  | 'url'
  | 'working';

/** `failed` is a checkout that did not open on the trial or plans step. */
export type OnboardingAnalyticsAction =
  | 'completed'
  | 'entered'
  | 'failed'
  | 'skipped';

/**
 * How a member answers the first question. `account` opens the choice between
 * `x` and `instagram`; `questions` is the way on without either of them.
 */
export type OnboardingAnalyticsAnswer =
  | 'account'
  | 'instagram'
  | 'no_website'
  | 'questions'
  | 'website'
  | 'x';

/** `rejected` is an address or handle the page could not take. */
export type OnboardingAnalyticsAnswerOutcome = 'chosen' | 'rejected';

/** `returned_unpaid` is a member back from Stripe without a payment. */
export type OnboardingAnalyticsCheckoutAction =
  | 'opened'
  | 'pay_pressed'
  | 'refused'
  | 'returned_unpaid';

/** Why Pay opened no checkout: a fixed group, never the error's own text. */
export type OnboardingAnalyticsRefusal =
  | 'link_unread'
  | 'not_allowed'
  | 'rate_limited'
  | 'rejected'
  | 'server_error'
  | 'unknown';

type ClipperAnalyticsFlow = 'quick' | 'review';
type ClipperAnalyticsMode = 'avatar' | 'raw-cut';
type ClipperAnalyticsSourceKind = 'library' | 'upload' | 'youtube';

/** The public signup method the user selected. */
type SignupMethod = 'google' | 'magic_link' | 'password';

/** The checkout branch created from the onboarding handoff. */
export type CheckoutKind = 'credits' | 'managed_credits' | 'plan';

/** Bounded source marker for the funnel handoff being tracked. */
type FunnelHandoffSource = 'post_signup' | 'stripe_return';

/** Content surface counted as activation after a successful publish. */
type ActivationSurface = 'newsletter';

/**
 * Which generation path produced a compose-surface draft. Desktop paths run
 * over the local IPC bridge; the cloud path (no source) generates server-side.
 */
type PromptGeneratedSource = 'desktop-ipc' | 'desktop-ipc-fallback';

/** Which studio editor surface was opened — the project index or the canvas. */
type StudioEditorSurface = 'canvas' | 'index';

/** Bounded workflow execution surface; node-level runs stay intentionally out. */
type WorkflowRunType = 'batch' | 'editor';

export type ConversationShellState = 'canvas' | 'conversation' | 'overlay';

export type ConversationShellTransition =
  | 'browser'
  | 'canvas_change'
  | 'canvas_launch'
  | 'conversation_return'
  | 'initial_restore'
  | 'overlay_dismiss'
  | 'overlay_open';

export type ConversationShellRestorationFailureReason =
  | 'invalid_overlay'
  | 'invalid_thread';

type ConversationShellDeploymentMode =
  | 'community'
  | 'desktop_cloud'
  | 'desktop_self_hosted'
  | 'saas'
  | 'unknown';

export interface ConversationShellTelemetryContext {
  readonly deploymentMode: ConversationShellDeploymentMode;
}

/**
 * Property shape for each event. Keys map 1:1 to {@link ANALYTICS_EVENTS} values.
 * Every property is a bounded identifier — never free-text.
 */
export interface AnalyticsEventProperties {
  [ANALYTICS_EVENTS.APP_RAIL_NAVIGATED]: AppRailNavigationEvent;
  [ANALYTICS_EVENTS.APP_RAIL_REORDERED]: AppRailReorderEvent;
  [ANALYTICS_EVENTS.AGENT_THREAD_CREATED]: {
    /** Optional agent-type slug (e.g. the configured agent kind), never a title. */
    readonly agentType?: string;
  };
  [ANALYTICS_EVENTS.BRAND_OS_DRAFT_ACCEPTED]: {
    readonly source: 'public_preview';
  };
  [ANALYTICS_EVENTS.BRAND_OS_DRAFT_SAVED]: {
    readonly source: 'public_preview';
  };
  [ANALYTICS_EVENTS.BRAND_OS_FIRST_GENERATION]: {
    readonly source: 'public_preview';
  };
  [ANALYTICS_EVENTS.CONVERSATION_SHELL_TRANSITION]: {
    readonly fromState: ConversationShellState;
    readonly toState: ConversationShellState;
    readonly transition: ConversationShellTransition;
  } & ConversationShellTelemetryContext;
  [ANALYTICS_EVENTS.CONVERSATION_SHELL_SESSION]: ConversationShellTelemetryContext;
  [ANALYTICS_EVENTS.CONVERSATION_SHELL_RESTORATION_FAILURE]: {
    readonly reason: ConversationShellRestorationFailureReason;
  } & ConversationShellTelemetryContext;
  [ANALYTICS_EVENTS.CONVERSATION_SHELL_SCOPE_CORRECTION]: {
    readonly outcome: AnalyticsOutcome;
    readonly source: 'surface_adapter';
  } & ConversationShellTelemetryContext;
  [ANALYTICS_EVENTS.CONVERSATION_SHELL_OVERLAY_ABANDONMENT]: {
    readonly overlayClass:
      | 'library_picker'
      | 'notifications'
      | 'workflow_picker';
  } & ConversationShellTelemetryContext;
  [ANALYTICS_EVENTS.CONVERSATION_SHELL_APPROVAL]: {
    readonly action: 'approve' | 'execute' | 'reject' | 'revoke';
    readonly integrity: 'blocked' | 'matched' | 'not_applicable';
    readonly outcome: AnalyticsOutcome;
  } & ConversationShellTelemetryContext;
  [ANALYTICS_EVENTS.CONVERSATION_SHELL_PERFORMANCE]: {
    readonly deviceClass: 'desktop' | 'mobile';
    readonly durationMs: number;
    readonly metric: 'first_useful_paint';
    readonly routeClass: 'agent' | 'management' | 'product';
  } & ConversationShellTelemetryContext;
  [ANALYTICS_EVENTS.CONVERSATION_SHELL_ERROR]: {
    readonly code:
      | 'render_failed'
      | 'request_failed'
      | 'restoration_failed'
      | 'scope_sync_failed';
    readonly stage: 'render' | 'restoration' | 'scope';
  } & ConversationShellTelemetryContext;
  [ANALYTICS_EVENTS.SIGNUP_STARTED]: {
    readonly hasCloudHandoff: boolean;
    readonly hasCreditsIntent: boolean;
    readonly hasPlanIntent: boolean;
    readonly method: SignupMethod;
  };
  [ANALYTICS_EVENTS.SIGNUP_COMPLETED]: {
    readonly handoffSource: Extract<FunnelHandoffSource, 'post_signup'>;
    readonly hasCloudHandoff: boolean;
    readonly hasCreditsIntent: boolean;
    readonly hasPlanIntent: boolean;
  };
  [ANALYTICS_EVENTS.CHECKOUT_STARTED]: {
    readonly checkoutKind: CheckoutKind;
    readonly handoffSource: Extract<FunnelHandoffSource, 'post_signup'>;
  };
  [ANALYTICS_EVENTS.CHECKOUT_COMPLETED]: {
    readonly checkoutKind: CheckoutKind;
    readonly handoffSource: Extract<FunnelHandoffSource, 'stripe_return'>;
  };
  [ANALYTICS_EVENTS.FIRST_CREDIT_PURCHASED]: {
    readonly checkoutKind: Extract<CheckoutKind, 'credits' | 'managed_credits'>;
    readonly handoffSource: Extract<FunnelHandoffSource, 'stripe_return'>;
  };
  [ANALYTICS_EVENTS.ONBOARDING_COMPLETED]: Record<string, never>;
  /** A handle claimed on genfeed.ai, applied after sign-up. Never the handle. */
  [ANALYTICS_EVENTS.HANDLE_CLAIMED]: {
    readonly outcome: ClaimHandleOutcome;
  };
  /**
   * One sighting of the top progress bar. Routes are patterns with parameter
   * names (`/:orgSlug/:brandSlug/library`), never a slug, record id or query.
   */
  [ANALYTICS_EVENTS.NAVIGATION_BLOCKED]: {
    readonly fromRoute: string;
    readonly navigationType: 'push' | 'replace' | 'traverse';
    readonly outcome: NavigationBlockedOutcome;
    readonly toRoute: string;
    /** Milliseconds from the router transition start to commit or give-up. */
    readonly waitMs: number;
  };
  [ANALYTICS_EVENTS.EXPERT_ONBOARDING_STEP]: {
    readonly action: ExpertOnboardingAnalyticsAction;
    readonly step: ExpertOnboardingAnalyticsStep;
  };
  /** The kind of answer to the first question, never what was typed. */
  [ANALYTICS_EVENTS.ONBOARDING_ANSWER]: {
    readonly answer: OnboardingAnalyticsAnswer;
    readonly outcome: OnboardingAnalyticsAnswerOutcome;
  };
  [ANALYTICS_EVENTS.ONBOARDING_CHECKOUT]: {
    readonly action: OnboardingAnalyticsCheckoutAction;
    /** Set on `refused` only. */
    readonly reason?: OnboardingAnalyticsRefusal;
  };
  /** Which brand question was answered, never the answer. */
  [ANALYTICS_EVENTS.ONBOARDING_QUESTION_ANSWERED]: {
    readonly question: OnboardingBrandInterviewField;
  };
  [ANALYTICS_EVENTS.ONBOARDING_STEP]: {
    readonly action: OnboardingAnalyticsAction;
    readonly step: OnboardingAnalyticsStep;
  };
  [ANALYTICS_EVENTS.EXPERT_FIRST_SYSTEM_GENERATED]: {
    readonly outcome: AnalyticsOutcome;
    /** Item count only; never plan content. */
    readonly itemCount: number;
    readonly isUsingInterviewPlatforms: boolean;
  };
  [ANALYTICS_EVENTS.EXPERT_FIRST_SYSTEM_ITEM_REVIEWED]: {
    readonly action: 'approve' | 'edit' | 'reject';
  };
  [ANALYTICS_EVENTS.CONTENT_WRITE_OPENED]: Record<string, never>;
  [ANALYTICS_EVENTS.CONTENT_WRITE_BLANK_DRAFT_STARTED]: {
    /** Whether the draft was seeded from a preselected ingredient. */
    readonly hasPrefilledIngredient: boolean;
    /** Connected-platform slug (e.g. "x", "linkedin"), never post content. */
    readonly platform: string;
  };
  [ANALYTICS_EVENTS.CONTENT_WRITE_PROMPT_GENERATED]: {
    /** Connected- or desktop-platform slug, never the prompt/generated text. */
    readonly platform: string;
    /** Which generation path ran; absent for the default cloud path. */
    readonly source?: PromptGeneratedSource;
  };
  [ANALYTICS_EVENTS.STUDIO_EDITOR_OPENED]: {
    readonly surface: StudioEditorSurface;
  };
  [ANALYTICS_EVENTS.GENERATION_STARTED]: {
    readonly clipFlow?: ClipperAnalyticsFlow;
    readonly clipperMode?: ClipperAnalyticsMode;
    readonly clipperSourceKind?: ClipperAnalyticsSourceKind;
    readonly generationType: GenerationType;
  };
  [ANALYTICS_EVENTS.GENERATION_COMPLETED]: {
    readonly clipFlow?: ClipperAnalyticsFlow;
    readonly clipperMode?: ClipperAnalyticsMode;
    readonly clipperSourceKind?: ClipperAnalyticsSourceKind;
    readonly generationType: GenerationType;
    readonly outcome: AnalyticsOutcome;
  };
  [ANALYTICS_EVENTS.POST_PUBLISHED]: {
    /** Connected-platform slug (e.g. "x", "linkedin"), never post content. */
    readonly platform: string;
  };
  [ANALYTICS_EVENTS.PUBLIC_YOUTUBE_CLIPPER_PROJECT_CLAIMED]: {
    readonly source: 'public_preview';
  };
  [ANALYTICS_EVENTS.FIRST_SUCCESSFUL_GENERATION]: {
    readonly generationType: GenerationType;
  };
  [ANALYTICS_EVENTS.FIRST_SUCCESSFUL_PUBLISH]: {
    /** Connected-platform slug (e.g. "x", "linkedin"), never post content. */
    readonly platform: string;
    readonly surface: ActivationSurface;
  };
  [ANALYTICS_EVENTS.UI_ACTION_CLICKED]: {
    /** `action` slug set on the Button, e.g. `clipper.export`; never user text. */
    readonly action: string;
    /** Product app slug the click happened in. */
    readonly app: string;
  };
  [ANALYTICS_EVENTS.WORKFLOW_TEMPLATE_OPENED]: {
    campaign: 'fashion-camera-loop';
    template: import('@genfeedai/contracts/constants/camera-workflow.constant').CameraWorkflow;
    source: import('@genfeedai/contracts/constants/camera-workflow.constant').CameraSource;
  };
  [ANALYTICS_EVENTS.WORKFLOW_RUN_STARTED]: {
    readonly workflowType: WorkflowRunType;
  };
  [ANALYTICS_EVENTS.WORKFLOW_RUN_COMPLETED]: {
    readonly outcome: AnalyticsOutcome;
    readonly workflowType: WorkflowRunType;
  };
}
