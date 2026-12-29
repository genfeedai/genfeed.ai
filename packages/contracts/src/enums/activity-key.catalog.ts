/**
 * Structured vocabulary for ActivityKey wire values.
 *
 * Wire format stays flat kebab-case strings (Postgres / Prisma). Call sites that
 * need hierarchy use `ActivityKeys` (see activity-keys.tree.ts). Descriptions
 * resolve to message ids + params so UI callers can format them with their
 * locale catalog without changing this persisted vocabulary.
 */

import { ActivityKey, ActivitySource } from './activity.enum';
import { CreditTransactionCategory } from './credit.enum';

const HYPHENS_PATTERN = /-/g;
const BYOK_PREFIX_PATTERN = /^\[BYOK\]\s*/;
const JSON_START_PATTERN = /^[{[]/;
const SEPARATOR_RUNS_PATTERN = /[_-]+/g;
const WHITESPACE_RUNS_PATTERN = /\s+/g;
const WORD_INITIALS_PATTERN = /\b\w/g;

/**
 * ICU `select` selectors must be valid identifiers — FormatJS rejects hyphens
 * (`EXPECT_SELECT_ARGUMENT_SELECTOR_FRAGMENT`). `CreditTransactionCategory.BYOK_USAGE`
 * stays `byok-usage` on the wire (Postgres / Prisma); this maps only the
 * message-facing selector consumed by `apps/web/messages/*` and the
 * `formatActivityMessage` fallback below.
 */
const BYOK_USAGE_SELECTOR = 'byok_usage';
const TRANSFER_IN_SELECTOR = 'transfer_in';
const TRANSFER_OUT_SELECTOR = 'transfer_out';

const ICU_CREDIT_CATEGORY_SELECTORS: Readonly<Record<string, string>> = {
  [CreditTransactionCategory.BYOK_USAGE]: BYOK_USAGE_SELECTOR,
  [CreditTransactionCategory.TRANSFER_IN]: TRANSFER_IN_SELECTOR,
  [CreditTransactionCategory.TRANSFER_OUT]: TRANSFER_OUT_SELECTOR,
};

function toIcuSafeCreditCategory(category: string): string {
  return ICU_CREDIT_CATEGORY_SELECTORS[category] ?? category;
}

/** Lifecycle phase of an activity event (template axis). */
export type ActivityLifecycle =
  | 'processing'
  | 'completed'
  | 'failed'
  | 'scheduled'
  | 'published'
  | 'created'
  | 'disconnected'
  | 'flagged'
  | 'skipped';

/**
 * Verb / transform applied to the subject. `generate` is the default when the
 * wire key has no explicit operation segment (e.g. `image-processing`).
 */
export type ActivityOperation =
  | 'generate'
  | 'reframe'
  | 'upscale'
  | 'enhance'
  | 'remix'
  | 'publish'
  | 'train'
  | 'credit'
  | 'connect'
  | 'import'
  | 'moderate'
  | 'relocate'
  | 'run'
  | 'deliver';

export interface ActivityKeyParts {
  key: string;
  lifecycle: ActivityLifecycle;
  operation: ActivityOperation;
  /** Machine subject token: image | video | post | prompt | … */
  subject: string;
}

/**
 * Stable message handle resolved by the app locale catalog.
 */
export type ActivityMessageId =
  | 'activity.lifecycle.processing'
  | 'activity.lifecycle.completed'
  | 'activity.lifecycle.failed'
  | 'activity.lifecycle.scheduled'
  | 'activity.lifecycle.published'
  | 'activity.lifecycle.created'
  | 'activity.lifecycle.disconnected'
  | 'activity.lifecycle.flagged'
  | 'activity.lifecycle.skipped'
  | 'activity.credits.change'
  | 'activity.credits.add'
  | 'activity.credits.remove'
  | 'activity.credits.reset'
  | 'activity.credits.remove_all'
  | 'activity.post.ready'
  | 'activity.post.manual'
  | 'activity.post.unverified'
  | 'activity.post.check_found'
  | 'activity.agent.review_changed'
  | 'activity.agent.review_expired'
  | 'activity.agent.paused_low_credits'
  | 'activity.agent.input_requested'
  | 'activity.social.replies'
  | 'activity.credits.low'
  | 'activity.review.requested'
  | 'activity.collaboration.review_requested'
  | 'activity.collaboration.review_approved'
  | 'activity.collaboration.review_changes_requested'
  | 'activity.collaboration.mentioned'
  | 'activity.collaboration.handoff_received'
  | 'activity.report.delivered'
  | 'activity.trends.ready'
  | 'activity.breakout.remix_offered'
  | 'activity.publishing.drafts_ready'
  | 'activity.approval.requested'
  | 'activity.post.transition'
  | 'activity.brand_os_export.download'
  | 'activity.brand_os_export.publish'
  | 'activity.brand_os_export.revoke'
  | 'activity.brand_os_export.public_read'
  | 'activity.fallback';

export interface ActivityMessageDescriptor {
  id: ActivityMessageId;
  params: {
    amount: string;
    count: number;
    creditCategory: string;
    articleSubject: string;
    capitalizedSubject: string;
    fallbackSubject: string;
    /** Post transition source state, humanized; 'none' when not recorded. */
    fromState: string;
    operation: string;
    source: string;
    subject: string;
    /** Post transition target state, humanized; 'none' when not recorded. */
    toState: string;
  };
}

export type ActivityMessageFormatter = (
  descriptor: ActivityMessageDescriptor,
) => string;

/**
 * Exhaustive wire-key → message-id catalog.
 *
 * Keep the keys typed as ActivityKey so adding a persisted enum member cannot
 * ship until its customer-facing copy is deliberately assigned a message id.
 */
export const ACTIVITY_MESSAGE_ID_BY_KEY = {
  [ActivityKey.ARTICLE_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.ARTICLE_GENERATED]: 'activity.lifecycle.completed',
  [ActivityKey.ARTICLE_PROCESSING]: 'activity.lifecycle.processing',
  [ActivityKey.BRAND_RELOCATED]: 'activity.lifecycle.completed',
  [ActivityKey.CREDITS_ADD]: 'activity.credits.add',
  [ActivityKey.CREDITS_REMOVE]: 'activity.credits.remove',
  [ActivityKey.CREDITS_REMOVE_ALL]: 'activity.credits.remove_all',
  [ActivityKey.CREDITS_RESET]: 'activity.credits.reset',
  [ActivityKey.IMAGE_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.IMAGE_GENERATED]: 'activity.lifecycle.completed',
  [ActivityKey.IMAGE_PROCESSING]: 'activity.lifecycle.processing',
  [ActivityKey.IMAGE_REFRAME_COMPLETED]: 'activity.lifecycle.completed',
  [ActivityKey.IMAGE_REFRAME_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.IMAGE_REFRAME_PROCESSING]: 'activity.lifecycle.processing',
  [ActivityKey.IMAGE_UPSCALE_COMPLETED]: 'activity.lifecycle.completed',
  [ActivityKey.IMAGE_UPSCALE_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.IMAGE_UPSCALE_PROCESSING]: 'activity.lifecycle.processing',
  [ActivityKey.MEDIA_MODERATION_FLAGGED]: 'activity.lifecycle.flagged',
  [ActivityKey.MODELS_TRAINING_COMPLETED]: 'activity.lifecycle.completed',
  [ActivityKey.MODELS_TRAINING_CREATED]: 'activity.lifecycle.created',
  [ActivityKey.MODELS_TRAINING_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.AVATAR_TWIN_TRAINING_COMPLETED]: 'activity.lifecycle.completed',
  [ActivityKey.AVATAR_TWIN_TRAINING_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.MUSIC_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.MUSIC_GENERATED]: 'activity.lifecycle.completed',
  [ActivityKey.MUSIC_PROCESSING]: 'activity.lifecycle.processing',
  [ActivityKey.POST_CHECK_FOUND]: 'activity.post.check_found',
  [ActivityKey.POST_CREATED]: 'activity.lifecycle.created',
  [ActivityKey.POST_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.POST_GENERATED]: 'activity.post.ready',
  [ActivityKey.POST_MANUAL_POST_NEEDED]: 'activity.post.manual',
  [ActivityKey.POST_PROCESSING]: 'activity.lifecycle.processing',
  [ActivityKey.POST_PUBLISH_UNVERIFIED]: 'activity.post.unverified',
  [ActivityKey.POST_PUBLISHED]: 'activity.lifecycle.published',
  [ActivityKey.POST_SCHEDULED]: 'activity.lifecycle.scheduled',
  [ActivityKey.PROMPT_ENHANCE_COMPLETED]: 'activity.lifecycle.completed',
  [ActivityKey.PROMPT_ENHANCE_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.PROMPT_ENHANCE_PROCESSING]: 'activity.lifecycle.processing',
  [ActivityKey.PROMPT_REMIX_COMPLETED]: 'activity.lifecycle.completed',
  [ActivityKey.PROMPT_REMIX_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.PROMPT_REMIX_PROCESSING]: 'activity.lifecycle.processing',
  [ActivityKey.SOCIAL_HISTORY_IMPORT_COMPLETED]: 'activity.lifecycle.completed',
  [ActivityKey.SOCIAL_HISTORY_IMPORT_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.SOCIAL_HISTORY_IMPORT_SCHEDULED]: 'activity.lifecycle.scheduled',
  [ActivityKey.SOCIAL_HISTORY_IMPORT_SKIPPED]: 'activity.lifecycle.skipped',
  [ActivityKey.SOCIAL_INTEGRATION_DISCONNECTED]:
    'activity.lifecycle.disconnected',
  [ActivityKey.SOCIAL_INTEGRATION_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.VIDEO_COMPLETED]: 'activity.lifecycle.completed',
  [ActivityKey.VIDEO_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.VIDEO_GENERATED]: 'activity.lifecycle.completed',
  [ActivityKey.VIDEO_PROCESSING]: 'activity.lifecycle.processing',
  [ActivityKey.VIDEO_REFRAME_COMPLETED]: 'activity.lifecycle.completed',
  [ActivityKey.VIDEO_REFRAME_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.VIDEO_REFRAME_PROCESSING]: 'activity.lifecycle.processing',
  [ActivityKey.VIDEO_SCHEDULED]: 'activity.lifecycle.scheduled',
  [ActivityKey.VIDEO_UPSCALE_COMPLETED]: 'activity.lifecycle.completed',
  [ActivityKey.VIDEO_UPSCALE_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.VIDEO_UPSCALE_PROCESSING]: 'activity.lifecycle.processing',
  [ActivityKey.VOICE_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.VOICE_GENERATED]: 'activity.lifecycle.completed',
  [ActivityKey.VOICE_PROCESSING]: 'activity.lifecycle.processing',
  [ActivityKey.WORKFLOW_EXECUTION_COMPLETED]: 'activity.lifecycle.completed',
  [ActivityKey.WORKFLOW_EXECUTION_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.AGENT_RUN_COMPLETED]: 'activity.lifecycle.completed',
  [ActivityKey.AGENT_RUN_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.AGENT_RUN_DELIVERY_FAILED]: 'activity.lifecycle.failed',
  [ActivityKey.AGENT_INPUT_REQUESTED]: 'activity.agent.input_requested',
  [ActivityKey.AGENT_REVIEW_CHANGED]: 'activity.agent.review_changed',
  [ActivityKey.AGENT_REVIEW_EXPIRED]: 'activity.agent.review_expired',
  [ActivityKey.AGENT_PAUSED_LOW_CREDITS]: 'activity.agent.paused_low_credits',
  [ActivityKey.SOCIAL_REPLIES_RECEIVED]: 'activity.social.replies',
  [ActivityKey.CREDITS_LOW]: 'activity.credits.low',
  [ActivityKey.WORKFLOW_REVIEW_REQUESTED]: 'activity.review.requested',
  [ActivityKey.ASSET_REVIEW_REQUESTED]:
    'activity.collaboration.review_requested',
  [ActivityKey.ASSET_REVIEW_APPROVED]: 'activity.collaboration.review_approved',
  [ActivityKey.ASSET_REVIEW_CHANGES_REQUESTED]:
    'activity.collaboration.review_changes_requested',
  [ActivityKey.MENTIONED]: 'activity.collaboration.mentioned',
  [ActivityKey.AGENT_HANDOFF_RECEIVED]:
    'activity.collaboration.handoff_received',
  [ActivityKey.WORKFLOW_REPORT_DELIVERED]: 'activity.report.delivered',
  [ActivityKey.TREND_SUMMARY_READY]: 'activity.trends.ready',
  [ActivityKey.BREAKOUT_REMIX_OFFERED]: 'activity.breakout.remix_offered',
  [ActivityKey.DRAFTS_READY_FOR_REVIEW]: 'activity.publishing.drafts_ready',
  [ActivityKey.MCP_APPROVAL_REQUESTED]: 'activity.approval.requested',
  // Audit rows read as the event they record, not a generic subject label.
  [ActivityKey.POST_LIFECYCLE_TRANSITION]: 'activity.post.transition',
  [ActivityKey.BRAND_OS_EXPORT_DOWNLOAD]: 'activity.brand_os_export.download',
  [ActivityKey.BRAND_OS_EXPORT_PUBLISH]: 'activity.brand_os_export.publish',
  [ActivityKey.BRAND_OS_EXPORT_REVOKE]: 'activity.brand_os_export.revoke',
  [ActivityKey.BRAND_OS_EXPORT_PUBLIC_READ]:
    'activity.brand_os_export.public_read',
} as const satisfies Readonly<Record<ActivityKey, ActivityMessageId>>;

const ACTIVITY_MESSAGE_ID_LOOKUP: Readonly<
  Partial<Record<string, ActivityMessageId>>
> = ACTIVITY_MESSAGE_ID_BY_KEY;

const LIFECYCLE_BY_TOKEN: Readonly<Partial<Record<string, ActivityLifecycle>>> =
  {
    completed: 'completed',
    created: 'created',
    disconnected: 'disconnected',
    failed: 'failed',
    generated: 'completed',
    processing: 'processing',
    published: 'published',
    scheduled: 'scheduled',
    skipped: 'skipped',
  };

const OPERATION_TOKENS = new Set(['enhance', 'reframe', 'remix', 'upscale']);

const HISTORY_IMPORT_LIFECYCLES = new Set<ActivityLifecycle>([
  'completed',
  'failed',
  'scheduled',
  'skipped',
]);

const MODEL_TRAINING_LIFECYCLES = new Set<ActivityLifecycle>([
  'completed',
  'created',
  'failed',
]);
const CONTENT_PUBLISH_LIFECYCLES = new Set<ActivityLifecycle>([
  'failed',
  'published',
  'scheduled',
]);

function pickLifecycle(
  tail: string,
  allowed: ReadonlySet<ActivityLifecycle>,
  fallback: ActivityLifecycle,
): ActivityLifecycle {
  const lifecycle = LIFECYCLE_BY_TOKEN[tail];

  return lifecycle !== undefined && tail === lifecycle && allowed.has(lifecycle)
    ? lifecycle
    : fallback;
}

/** Subject display labels (English defaults; i18n keys use machine `subject`). */
const SUBJECT_LABELS: Record<string, string> = {
  'agent-run': 'agent run',
  article: 'article',
  'avatar-twin': 'digital twin training',
  brand: 'brand',
  content: 'content',
  credits: 'credits',
  image: 'image',
  integration: 'social integration',
  media: 'media asset',
  model: 'model training',
  music: 'music',
  post: 'post',
  prompt: 'prompt',
  video: 'video',
  voice: 'voice',
  'workflow-run': 'workflow run',
};

const OPERATION_LABELS: Record<ActivityOperation, string> = {
  connect: 'connect',
  credit: 'credit',
  enhance: 'enhance',
  generate: 'generate',
  import: 'import',
  moderate: 'moderate',
  publish: 'publish',
  reframe: 'reframe',
  deliver: 'deliver',
  relocate: 'relocate',
  remix: 'remix',
  run: 'run',
  train: 'train',
  upscale: 'upscale',
};

/** Multi-segment prefixes that are not `subject-op-phase`. */
const SPECIAL_PARSERS: Array<(key: string) => ActivityKeyParts | null> = [
  (key) => {
    if (
      key === 'credits-add' ||
      key === 'credits-remove' ||
      key === 'credits-remove-all' ||
      key === 'credits-reset'
    ) {
      return {
        key,
        lifecycle: 'completed',
        operation: 'credit',
        subject: 'credits',
      };
    }
    return null;
  },
  (key) => {
    if (key.startsWith('model-training-')) {
      const tail = key.slice('model-training-'.length);
      return {
        key,
        lifecycle: pickLifecycle(tail, MODEL_TRAINING_LIFECYCLES, 'processing'),
        operation: 'train',
        subject: 'model',
      };
    }
    if (key.startsWith('avatar-twin-training-')) {
      const tail = key.slice('avatar-twin-training-'.length);
      return {
        key,
        lifecycle: pickLifecycle(tail, MODEL_TRAINING_LIFECYCLES, 'processing'),
        operation: 'train',
        subject: 'avatar-twin',
      };
    }
    return null;
  },
  (key) => {
    if (key === 'post-check-found') {
      return {
        key,
        lifecycle: 'flagged',
        operation: 'publish',
        subject: 'post',
      };
    }
    if (key === 'content-publish-manual') {
      return {
        key,
        lifecycle: 'failed',
        operation: 'publish',
        subject: 'post',
      };
    }
    if (key.startsWith('content-publish-')) {
      const tail = key.slice('content-publish-'.length);
      return {
        key,
        lifecycle: pickLifecycle(
          tail,
          CONTENT_PUBLISH_LIFECYCLES,
          'processing',
        ),
        operation: 'publish',
        subject: 'post',
      };
    }
    if (key === 'content-created') {
      return {
        key,
        lifecycle: 'created',
        operation: 'generate',
        subject: 'post',
      };
    }
    return null;
  },
  (key) => {
    if (key.startsWith('integration-social-history-import-')) {
      const tail = key.slice('integration-social-history-import-'.length);
      return {
        key,
        lifecycle: pickLifecycle(tail, HISTORY_IMPORT_LIFECYCLES, 'scheduled'),
        operation: 'import',
        subject: 'integration',
      };
    }
    if (key.startsWith('integration-social-')) {
      const tail = key.slice('integration-social-'.length);
      return {
        key,
        lifecycle: tail === 'disconnected' ? 'disconnected' : 'failed',
        operation: 'connect',
        subject: 'integration',
      };
    }
    return null;
  },
  (key) => {
    if (key === 'media-moderation-flagged') {
      return {
        key,
        lifecycle: 'flagged',
        operation: 'moderate',
        subject: 'media',
      };
    }
    if (key === 'brand-relocated') {
      return {
        key,
        lifecycle: 'completed',
        operation: 'relocate',
        subject: 'brand',
      };
    }
    return null;
  },
  (key) => {
    if (key === 'credits-low' || key === 'agent-paused-low-credits') {
      return {
        key,
        lifecycle: 'completed',
        operation: 'credit',
        subject: 'credits',
      };
    }
    if (key === 'social-replies-received') {
      return {
        key,
        lifecycle: 'completed',
        operation: 'connect',
        subject: 'integration',
      };
    }
    if (key === 'agent-run-delivery-failed') {
      return {
        key,
        lifecycle: 'failed',
        operation: 'deliver',
        subject: 'agent-run',
      };
    }
    if (key.startsWith('agent-review-')) {
      return {
        key,
        lifecycle: 'completed',
        operation: 'run',
        subject: 'agent-run',
      };
    }
    for (const [prefix, subject] of [
      ['workflow-execution-', 'workflow-run'],
      ['agent-run-', 'agent-run'],
    ] as const) {
      if (key.startsWith(prefix)) {
        return {
          key,
          lifecycle:
            key.slice(prefix.length) === 'failed' ? 'failed' : 'completed',
          operation: 'run',
          subject,
        };
      }
    }
    return null;
  },
];

/**
 * Parse a wire ActivityKey string into subject / operation / lifecycle.
 * Unknown keys still produce a best-effort parse so new keys get free copy.
 */
export function parseActivityKey(key: string): ActivityKeyParts {
  const normalized = key.trim().toLowerCase();

  for (const parse of SPECIAL_PARSERS) {
    const special = parse(normalized);
    if (special) {
      return special;
    }
  }

  const segments = normalized.split('-').filter(Boolean);
  if (segments.length === 0) {
    return {
      key: normalized,
      lifecycle: 'completed',
      operation: 'generate',
      subject: 'content',
    };
  }

  const last = segments[segments.length - 1] ?? '';
  const lifecycle = LIFECYCLE_BY_TOKEN[last] ?? 'completed';
  const body = LIFECYCLE_BY_TOKEN[last] ? segments.slice(0, -1) : segments;

  if (body.length >= 2) {
    const maybeOp = body[body.length - 1] ?? '';
    if (OPERATION_TOKENS.has(maybeOp)) {
      return {
        key: normalized,
        lifecycle,
        operation: maybeOp as ActivityOperation,
        subject: body.slice(0, -1).join('-') || 'content',
      };
    }
  }

  return {
    key: normalized,
    lifecycle,
    operation: 'generate',
    subject: body.join('-') || 'content',
  };
}

const MEDIA_SUBJECTS: ReadonlySet<string> = new Set([
  'image',
  'music',
  'video',
  'voice',
]);

const MEDIA_GENERATION_OPERATIONS: ReadonlySet<ActivityOperation> = new Set([
  'generate',
  'reframe',
  'upscale',
]);

/** Whether the activity is about making one image, video, song or voice clip. */
export function isMediaGenerationKey(key: string): boolean {
  const { operation, subject } = parseActivityKey(key);
  return (
    MEDIA_SUBJECTS.has(subject) && MEDIA_GENERATION_OPERATIONS.has(operation)
  );
}

/** Whether the activity is a generation that finished, so it has a cost to show. */
export function isCompletedMediaGenerationKey(key: string): boolean {
  return (
    isMediaGenerationKey(key) && parseActivityKey(key).lifecycle === 'completed'
  );
}

export function getActivitySubjectLabel(subject: string): string {
  return SUBJECT_LABELS[subject] ?? subject.replace(HYPHENS_PATTERN, ' ');
}

export function getActivityOperationLabel(
  operation: ActivityOperation,
): string {
  return OPERATION_LABELS[operation];
}

function withIndefiniteArticle(noun: string): string {
  const word = noun.trim();
  if (!word) {
    return noun;
  }
  // "music" / "credits" / plurals skip article
  if (
    word.endsWith('s') ||
    word === 'music' ||
    word === 'content' ||
    word.includes(' ')
  ) {
    // multi-word subjects still get "a" when singular-ish
    if (word.includes(' ') && !word.endsWith('s')) {
      const first = word[0]?.toLowerCase() ?? '';
      return `${'aeiou'.includes(first) ? 'an' : 'a'} ${word}`;
    }
    return word;
  }
  const first = word[0]?.toLowerCase() ?? '';
  return `${'aeiou'.includes(first) ? 'an' : 'a'} ${word}`;
}

/**
 * Build a stable message descriptor for a locale catalog or English fallback.
 */
export function getActivityMessageDescriptor(
  key: string,
  value?: string | null,
): ActivityMessageDescriptor {
  const parts = parseActivityKey(key);
  const transition =
    key === ActivityKey.POST_LIFECYCLE_TRANSITION
      ? parsePostTransition(value)
      : null;
  const subjectLabel = getActivitySubjectLabel(parts.subject);
  const params = {
    amount: 'none',
    count: 0,
    creditCategory: 'none',
    articleSubject: withIndefiniteArticle(subjectLabel),
    capitalizedSubject: `${subjectLabel.charAt(0).toUpperCase()}${subjectLabel.slice(1)}`,
    fallbackSubject: humanizeToken(subjectLabel),
    fromState: transition ? capitalize(humanizeToken(transition.from)) : 'none',
    operation: getActivityOperationLabel(parts.operation),
    source: 'none',
    subject: subjectLabel,
    toState: transition ? capitalize(humanizeToken(transition.to)) : 'none',
  };
  const catalogId = ACTIVITY_MESSAGE_ID_LOOKUP[key];

  if (catalogId) {
    return { id: catalogId, params };
  }

  switch (parts.lifecycle) {
    case 'processing':
      return { id: 'activity.lifecycle.processing', params };
    case 'failed':
      return { id: 'activity.lifecycle.failed', params };
    case 'scheduled':
      return { id: 'activity.lifecycle.scheduled', params };
    case 'published':
      return { id: 'activity.lifecycle.published', params };
    case 'created':
      return { id: 'activity.lifecycle.created', params };
    case 'disconnected':
      return { id: 'activity.lifecycle.disconnected', params };
    case 'flagged':
      return { id: 'activity.lifecycle.flagged', params };
    case 'completed':
      return { id: 'activity.lifecycle.completed', params };
    default:
      return { id: 'activity.fallback', params };
  }
}

const CREDIT_ACTIVITY_SOURCE_LABELS: Record<string, string> = {
  [ActivitySource.BOT_GENERATION]: 'Agent conversation',
  [ActivitySource.IMAGE_GENERATION]: 'Image generation',
  [ActivitySource.VIDEO_GENERATION]: 'Video generation',
  [ActivitySource.MUSIC_GENERATION]: 'Music generation',
  [ActivitySource.ARTICLE_GENERATION]: 'Article generation',
  [ActivitySource.VOICE_GENERATION]: 'Voice generation',
  [ActivitySource.POST_GENERATION]: 'Post generation',
  [ActivitySource.PROMPT_ENHANCEMENT]: 'Prompt enhancement',
  [ActivitySource.PROMPT_REMIX]: 'Prompt remix',
  [ActivitySource.TWEET_REPLY]: 'Tweet reply',
  [ActivitySource.MODELS_TRAINING]: 'Model training',
  [ActivitySource.IMAGE_EVALUATION]: 'Image evaluation',
  [ActivitySource.VIDEO_EVALUATION]: 'Video evaluation',
  [ActivitySource.ARTICLE_EVALUATION]: 'Article evaluation',
  [ActivitySource.CONTENT_EVALUATION]: 'Content evaluation',
  [ActivitySource.VIDEO_REFRAME]: 'Video reframe',
  [ActivitySource.VIDEO_UPSCALE]: 'Video upscale',
  [ActivitySource.IMAGE_REFRAME]: 'Image reframe',
  [ActivitySource.IMAGE_UPSCALE]: 'Image upscale',
  [ActivitySource.PROMPT_CREATION]: 'Prompt creation',
  [ActivitySource.ARTICLE_ENHANCEMENT]: 'Article enhancement',
  [ActivitySource.ARTICLE_REMIX]: 'Article remix',
  [ActivitySource.POST_ENHANCEMENT]: 'Post enhancement',
  [ActivitySource.AVATAR_GENERATION]: 'Avatar generation',
  [ActivitySource.ASSET_GENERATION]: 'Asset generation',
  [ActivitySource.POST]: 'Content publish',
  [ActivitySource.SUBSCRIPTION]: 'Subscription credits',
  [ActivitySource.PAY_AS_YOU_GO]: 'Credit purchase',
  [ActivitySource.REFERRAL]: 'Affiliate reward',
  [ActivitySource.TRIAL_EXPIRED]: 'Free trial ended',
  [ActivitySource.PAYMENT_REVERSAL]: 'Refund or dispute',
  [ActivitySource.BRAND_INTERVIEW]: 'Brand context interview',
  [ActivitySource.EXPERT_FIRST_SYSTEM]: 'First content system generation',
  [ActivitySource.TREND_SCAN]: 'Trend research',
  [ActivitySource.ARTICLE_VIRALITY_ANALYSIS]: 'Article virality analysis',
  [ActivitySource.ARTICLE_PROMPT_GENERATION]: 'Article prompt generation',
};

export function getCreditActivitySourceLabel(
  source: string | undefined,
): string | undefined {
  return source ? CREDIT_ACTIVITY_SOURCE_LABELS[source] : undefined;
}

export function getCreditActivityKey(
  category: string | null | undefined,
): ActivityKey | undefined {
  switch (category) {
    case CreditTransactionCategory.ADD:
    case CreditTransactionCategory.REFUND:
    case CreditTransactionCategory.ROLLOVER:
    case CreditTransactionCategory.TRANSFER_IN:
      return ActivityKey.CREDITS_ADD;
    case CreditTransactionCategory.DEDUCT:
    case CreditTransactionCategory.EXPIRE:
    case CreditTransactionCategory.BYOK_USAGE:
    case CreditTransactionCategory.TRANSFER_OUT:
      return ActivityKey.CREDITS_REMOVE;
    case CreditTransactionCategory.RESET:
      return ActivityKey.CREDITS_RESET;
    default:
      return undefined;
  }
}

export function getCreditActivityMessageDescriptor(
  key: string,
  value: string | undefined,
  source?: string,
): ActivityMessageDescriptor {
  const parsed = parseCreditActivityValue(value);
  const descriptor = getActivityMessageDescriptor(key);
  const category =
    parsed.category ??
    (key === ActivityKey.CREDITS_ADD
      ? CreditTransactionCategory.ADD
      : key === ActivityKey.CREDITS_RESET
        ? CreditTransactionCategory.RESET
        : CreditTransactionCategory.DEDUCT);
  const count =
    parsed.amount === null
      ? 0
      : category === CreditTransactionCategory.RESET
        ? parsed.amount
        : Math.abs(parsed.amount);
  return {
    ...descriptor,
    params: {
      ...descriptor.params,
      amount:
        parsed.amount === null
          ? 'none'
          : count.toLocaleString('en-US', { maximumFractionDigits: 20 }),
      count,
      creditCategory: toIcuSafeCreditCategory(category),
      source:
        parsed.description ?? getCreditActivitySourceLabel(source) ?? 'none',
    },
  };
}

export function getCreditActivityChangeDescriptor(
  key: string,
  value: string | undefined,
): ActivityMessageDescriptor | null {
  const descriptor = getCreditActivityMessageDescriptor(key, value);
  return descriptor.params.amount === 'none'
    ? null
    : { ...descriptor, id: 'activity.credits.change' };
}

/** Read the amount and charge reason from persisted credit activity values. */
export function parseCreditActivityValue(value: string | undefined): {
  amount: number | null;
  category?: CreditTransactionCategory;
  description: string | undefined;
} {
  let payload: unknown;
  try {
    payload = JSON.parse(value ?? '');
  } catch {
    payload = value;
  }
  const record =
    payload !== null && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : undefined;
  const rawAmount = record ? record.value : payload;
  const amount =
    typeof rawAmount === 'number' ||
    (typeof rawAmount === 'string' && rawAmount.trim())
      ? Number(rawAmount)
      : Number.NaN;
  const description =
    typeof record?.description === 'string'
      ? record.description.replace(BYOK_PREFIX_PATTERN, '').trim()
      : undefined;

  return {
    amount: Number.isFinite(amount) ? amount : null,
    ...(Object.values(CreditTransactionCategory).includes(
      record?.category as CreditTransactionCategory,
    )
      ? { category: record?.category as CreditTransactionCategory }
      : {}),
    description:
      description && !JSON_START_PATTERN.test(description)
        ? description
        : undefined,
  };
}

/** English fallback for non-app consumers that do not own a locale catalog. */
export function formatActivityMessage(
  descriptor: ActivityMessageDescriptor,
): string {
  const subject = descriptor.params.subject;
  const operation = descriptor.params.operation;
  const articleSubject = descriptor.params.articleSubject;

  switch (descriptor.id) {
    case 'activity.lifecycle.processing':
      if (operation === 'reframe') {
        return `Reframing ${articleSubject}...`;
      }
      if (operation === 'upscale') {
        return `Upscaling ${articleSubject}...`;
      }
      if (operation === 'enhance') {
        return `Enhancing ${articleSubject}...`;
      }
      if (operation === 'remix') {
        return `Remixing ${articleSubject}...`;
      }
      if (operation === 'train') {
        return `Starting ${subject}...`;
      }
      if (operation === 'publish') {
        return `Processing ${articleSubject}...`;
      }
      return `Generating ${articleSubject}...`;

    case 'activity.lifecycle.completed':
      if (operation === 'reframe') {
        return `Reframed ${articleSubject}`;
      }
      if (operation === 'upscale') {
        return `Upscaled ${articleSubject}`;
      }
      if (operation === 'enhance') {
        return `Enhanced ${articleSubject}`;
      }
      if (operation === 'remix') {
        return `Remixed ${articleSubject}`;
      }
      if (operation === 'train') {
        return `Completed ${subject}`;
      }
      if (operation === 'relocate') {
        return `${descriptor.params.capitalizedSubject} relocated`;
      }
      if (operation === 'run') {
        return `${descriptor.params.capitalizedSubject} completed`;
      }
      return `Generated ${articleSubject}`;

    case 'activity.lifecycle.failed':
      if (operation === 'reframe') {
        return `Failed to reframe ${subject}`;
      }
      if (operation === 'upscale') {
        return `Failed to upscale ${subject}`;
      }
      if (operation === 'enhance') {
        return `Failed to enhance ${subject}`;
      }
      if (operation === 'remix') {
        return `Failed to remix ${subject}`;
      }
      if (operation === 'train') {
        return `${descriptor.params.capitalizedSubject} failed`;
      }
      if (operation === 'publish') {
        return `Failed to publish ${subject}`;
      }
      if (operation === 'connect' || operation === 'run') {
        return `${descriptor.params.capitalizedSubject} failed`;
      }
      if (operation === 'deliver') {
        return `Couldn't deliver the ${subject} update`;
      }
      return `Failed to generate ${subject}`;

    case 'activity.lifecycle.scheduled':
      return `Scheduled ${articleSubject}`;

    case 'activity.lifecycle.published':
      return `Published ${articleSubject}`;

    case 'activity.lifecycle.created':
      if (operation === 'train') {
        return `Started ${subject}`;
      }
      return `Created ${articleSubject}`;

    case 'activity.lifecycle.disconnected':
      return `${descriptor.params.capitalizedSubject} disconnected`;

    case 'activity.lifecycle.flagged':
      return `${descriptor.params.capitalizedSubject} flagged for review`;

    case 'activity.credits.change': {
      const { count, creditCategory } = descriptor.params;
      const amount = count.toLocaleString('en-US', {
        maximumFractionDigits: 20,
      });
      const units = count === 1 ? 'credit' : 'credits';
      if (creditCategory === BYOK_USAGE_SELECTOR) return 'No credits charged';
      if (creditCategory === CreditTransactionCategory.RESET)
        return `Balance set to ${amount} ${units}`;
      const isAddition =
        creditCategory === TRANSFER_IN_SELECTOR ||
        [
          CreditTransactionCategory.ADD,
          CreditTransactionCategory.REFUND,
          CreditTransactionCategory.ROLLOVER,
        ].includes(creditCategory as CreditTransactionCategory);
      return `${isAddition ? '+' : '−'}${amount} ${units}`;
    }
    case 'activity.credits.add':
    case 'activity.credits.remove':
    case 'activity.credits.reset': {
      const reason =
        descriptor.params.source === 'none'
          ? undefined
          : descriptor.params.source;
      switch (descriptor.params.creditCategory) {
        case CreditTransactionCategory.REFUND:
          return reason ? `Credit refund: ${reason}` : 'Credits refunded';
        case CreditTransactionCategory.EXPIRE:
          return reason ? `Credits expired: ${reason}` : 'Credits expired';
        case CreditTransactionCategory.ROLLOVER:
          return reason
            ? `Credits rolled over: ${reason}`
            : 'Credits rolled over';
        case CreditTransactionCategory.RESET:
          return reason
            ? `Credit balance reset: ${reason}`
            : 'Credit balance reset';
        case BYOK_USAGE_SELECTOR:
          return `${reason ?? 'AI usage'} (your API key)`;
        case TRANSFER_IN_SELECTOR:
          return reason ? `Credits received: ${reason}` : 'Credits received';
        case TRANSFER_OUT_SELECTOR:
          return reason ? `Credits sent: ${reason}` : 'Credits sent';
        default:
          if (reason) return reason;
          if (descriptor.id === 'activity.credits.add') return 'Credits added';
          if (descriptor.id === 'activity.credits.reset')
            return 'Credit balance reset';
          return 'Credit usage — details unavailable';
      }
    }
    case 'activity.credits.remove_all':
      return 'Removed all credits';

    case 'activity.post.manual':
      return 'Post this by hand';

    case 'activity.post.unverified':
      return 'Could not confirm this post';

    case 'activity.post.check_found':
      return 'Check this post before it goes out';

    case 'activity.post.ready':
      return 'Content is ready for review';

    case 'activity.agent.input_requested':
      return 'Agent is waiting on your answer';

    case 'activity.agent.review_changed':
      return 'Agent review updated';

    case 'activity.agent.review_expired':
      return 'Agent review expired';

    case 'activity.agent.paused_low_credits':
      return 'Agent paused: not enough credits';

    case 'activity.social.replies':
      return 'New replies to your posts';

    case 'activity.credits.low':
      return 'Credits are running low';

    case 'activity.review.requested':
      return 'Review needed';

    case 'activity.collaboration.review_requested':
      return 'Asked to review';

    case 'activity.collaboration.review_approved':
      return 'Review approved';

    case 'activity.collaboration.review_changes_requested':
      return 'Changes requested';

    case 'activity.collaboration.mentioned':
      return 'You were mentioned';

    case 'activity.collaboration.handoff_received':
      return 'Handed you a task';

    case 'activity.report.delivered':
      return 'Workflow report ready';

    case 'activity.trends.ready':
      return 'Trend summary ready';

    case 'activity.breakout.remix_offered':
      return 'A post is breaking out. Remix it';

    case 'activity.publishing.drafts_ready':
      return 'Drafts ready for review';

    case 'activity.approval.requested':
      return 'Tool approval needed';

    case 'activity.post.transition':
      return descriptor.params.fromState !== 'none' &&
        descriptor.params.toState !== 'none'
        ? `Post moved from ${descriptor.params.fromState} to ${descriptor.params.toState}`
        : 'Post state changed';

    case 'activity.brand_os_export.download':
      return 'Brand OS export downloaded';

    case 'activity.brand_os_export.publish':
      return 'Brand OS export published';

    case 'activity.brand_os_export.revoke':
      return 'Brand OS export revoked';

    case 'activity.brand_os_export.public_read':
      return 'Brand OS export opened from its public link';

    default:
      return descriptor.params.fallbackSubject;
  }
}

/** The states a `post.lifecycle.transition` row recorded, when it carries both. */
export function parsePostTransition(
  value?: string | null,
): { from: string; to: string } | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === 'object') {
      const { from, to } = parsed as Record<string, unknown>;
      if (typeof from === 'string' && typeof to === 'string' && from && to) {
        return { from, to };
      }
    }
  } catch {
    // A row without parseable from/to reads as the generic label.
  }
  return null;
}

function capitalize(value: string): string {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

function humanizeToken(value: string): string {
  return value
    .replace(SEPARATOR_RUNS_PATTERN, ' ')
    .replace(WHITESPACE_RUNS_PATTERN, ' ')
    .trim()
    .replace(WORD_INITIALS_PATTERN, (char: string) => char.toUpperCase());
}

/** Map wire key → coarse status for badges / background tasks. */
export function getActivityLifecycleStatus(
  key: string,
): 'processing' | 'completed' | 'failed' | 'pending' {
  // Saving a post has finished; created model-training jobs are still running.
  if (key === ActivityKey.POST_CREATED) return 'completed';
  const { lifecycle } = parseActivityKey(key);
  switch (lifecycle) {
    case 'processing':
    case 'created':
    case 'scheduled':
      return 'processing';
    case 'failed':
      return 'failed';
    case 'completed':
    case 'published':
    case 'disconnected':
    case 'flagged':
      return 'completed';
    default:
      return 'pending';
  }
}
