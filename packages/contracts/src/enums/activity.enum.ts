export enum ActivitySource {
  SCRIPT = 'system',
  SUPERADMIN = 'admin',
  SUBSCRIPTION = 'credits-subscription',
  PAY_AS_YOU_GO = 'credits-payg',
  VIDEO_GENERATION = 'video-generate',
  IMAGE_GENERATION = 'image-generate',
  MUSIC_GENERATION = 'music-generate',
  ARTICLE_GENERATION = 'article-generate',
  AVATAR_GENERATION = 'avatar-generate',
  ASSET_GENERATION = 'asset-generate',
  VIDEO_REFRAME = 'video-transform-reframe',
  VIDEO_UPSCALE = 'video-transform-upscale',
  IMAGE_REFRAME = 'image-transform-reframe',
  IMAGE_UPSCALE = 'image-transform-upscale',
  PROMPT_CREATION = 'prompt-create',
  PROMPT_ENHANCEMENT = 'prompt-enhance',
  PROMPT_REMIX = 'prompt-generate-remix',
  ARTICLE_ENHANCEMENT = 'article-enhance',
  ARTICLE_REMIX = 'article-remix',
  ARTICLE_VIRALITY_ANALYSIS = 'article-analyze-virality',
  ARTICLE_PROMPT_GENERATION = 'article-generate-prompt',
  POST_ENHANCEMENT = 'post-enhance',
  IMAGE_EVALUATION = 'image-evaluate',
  VIDEO_EVALUATION = 'video-evaluate',
  ARTICLE_EVALUATION = 'article-evaluate',
  CONTENT_EVALUATION = 'content-evaluate',
  MODELS_TRAINING = 'model-train',
  POST = 'content-publish',
  POST_GENERATION = 'post-generate',
  TWEET_REPLY = 'tweet-generate-reply',
  SOCIAL_INTEGRATION = 'integration-social',
  WEB = 'web',
  BOT_GENERATION = 'bot-generate',
  VOICE_GENERATION = 'voice-generate',
  TREND_SCAN = 'trend-scan',
  /** A published post's metrics broke out of the account's baseline. */
  BREAKOUT_DETECTION = 'breakout-detection',
  BRAND_INTERVIEW = 'brand-interview',
  EXPERT_FIRST_SYSTEM = 'expert-first-system',
  BRAND_RELOCATION = 'brand-relocation',
  REFERRAL = 'credits-referral',
  /** Free credits left when a never-paid organization's trial ends. */
  TRIAL_EXPIRED = 'credits-trial-expired',
  /** Bought credits moved because their payment was refunded or disputed. */
  PAYMENT_REVERSAL = 'credits-payment-reversal',
  /** Media moderation classifier (#4880). */
  MEDIA_MODERATION = 'media-moderate',
  /** Agent chat LLM rounds, settled at exact provider cost × margin. */
  AGENT_CHAT = 'agent-chat',
  WORKFLOW_EXECUTION = 'workflow-execute',
  AGENT_RUN = 'agent-run',
  AGENT_REVIEW = 'agent-review',
  MCP_APPROVAL = 'mcp-approval',
  POST_LIFECYCLE = 'post-lifecycle',
  BRAND_OS_EXPORT = 'brand-os-export',
  /** A teammate's review request, review decision or mention (#9947). */
  COLLABORATION = 'collaboration',
}

/**
 * Flat wire vocabulary for Activity.key (Postgres string column).
 *
 * Do not nest this enum — values are persisted and grepped as kebab-case.
 * For hierarchical DX use `ActivityKeys.video.reframe.processing` (same
 * strings). For copy, use `parseActivityKey` / `getActivityMessageDescriptor`
 * — never add another per-key English switch.
 */
export enum ActivityKey {
  CREDITS_ADD = 'credits-add',
  CREDITS_REMOVE = 'credits-remove',
  CREDITS_REMOVE_ALL = 'credits-remove-all',
  CREDITS_RESET = 'credits-reset',
  IMAGE_PROCESSING = 'image-processing',
  IMAGE_GENERATED = 'image-generated',
  IMAGE_FAILED = 'image-failed',
  VIDEO_PROCESSING = 'video-processing',
  VIDEO_GENERATED = 'video-generated',
  VIDEO_COMPLETED = 'video-completed',
  VIDEO_FAILED = 'video-failed',
  VIDEO_SCHEDULED = 'video-scheduled',
  MUSIC_PROCESSING = 'music-processing',
  MUSIC_GENERATED = 'music-generated',
  MUSIC_FAILED = 'music-failed',
  MODELS_TRAINING_CREATED = 'model-training-created',
  MODELS_TRAINING_FAILED = 'model-training-failed',
  MODELS_TRAINING_COMPLETED = 'model-training-completed',
  /** A digital twin finished training and consent: it can make videos. */
  AVATAR_TWIN_TRAINING_COMPLETED = 'avatar-twin-training-completed',
  /** A digital twin failed training, or its consent was declined. */
  AVATAR_TWIN_TRAINING_FAILED = 'avatar-twin-training-failed',
  SOCIAL_INTEGRATION_FAILED = 'integration-social-failed',
  SOCIAL_INTEGRATION_DISCONNECTED = 'integration-social-disconnected',
  SOCIAL_HISTORY_IMPORT_SCHEDULED = 'integration-social-history-import-scheduled',
  SOCIAL_HISTORY_IMPORT_COMPLETED = 'integration-social-history-import-completed',
  SOCIAL_HISTORY_IMPORT_FAILED = 'integration-social-history-import-failed',
  SOCIAL_HISTORY_IMPORT_SKIPPED = 'integration-social-history-import-skipped',
  POST_PROCESSING = 'post-processing',
  POST_GENERATED = 'post-generated',
  POST_FAILED = 'content-publish-failed',
  /** The platform refused an API publish; the person posts it by hand. */
  POST_MANUAL_POST_NEEDED = 'content-publish-manual',
  /** The platform never confirmed whether a publish went out; check the account. */
  POST_PUBLISH_UNVERIFIED = 'content-publish-unverified',
  /** The free check found something in a post that has not gone out yet. */
  POST_CHECK_FOUND = 'post-check-found',
  POST_SCHEDULED = 'content-publish-scheduled',
  POST_PUBLISHED = 'content-publish-published',
  POST_CREATED = 'content-created',
  ARTICLE_PROCESSING = 'article-processing',
  ARTICLE_GENERATED = 'article-generated',
  ARTICLE_FAILED = 'article-failed',
  VIDEO_REFRAME_PROCESSING = 'video-reframe-processing',
  VIDEO_REFRAME_COMPLETED = 'video-reframe-completed',
  VIDEO_REFRAME_FAILED = 'video-reframe-failed',
  VIDEO_UPSCALE_PROCESSING = 'video-upscale-processing',
  VIDEO_UPSCALE_COMPLETED = 'video-upscale-completed',
  VIDEO_UPSCALE_FAILED = 'video-upscale-failed',
  IMAGE_REFRAME_PROCESSING = 'image-reframe-processing',
  IMAGE_REFRAME_COMPLETED = 'image-reframe-completed',
  IMAGE_REFRAME_FAILED = 'image-reframe-failed',
  IMAGE_UPSCALE_PROCESSING = 'image-upscale-processing',
  IMAGE_UPSCALE_COMPLETED = 'image-upscale-completed',
  IMAGE_UPSCALE_FAILED = 'image-upscale-failed',
  PROMPT_ENHANCE_PROCESSING = 'prompt-enhance-processing',
  PROMPT_ENHANCE_COMPLETED = 'prompt-enhance-completed',
  PROMPT_ENHANCE_FAILED = 'prompt-enhance-failed',
  VOICE_PROCESSING = 'voice-processing',
  VOICE_GENERATED = 'voice-generated',
  VOICE_FAILED = 'voice-failed',
  PROMPT_REMIX_PROCESSING = 'prompt-remix-processing',
  PROMPT_REMIX_COMPLETED = 'prompt-remix-completed',
  PROMPT_REMIX_FAILED = 'prompt-remix-failed',
  BRAND_RELOCATED = 'brand-relocated',
  /** A live moderation verdict flagged an asset for review (#4880). */
  MEDIA_MODERATION_FLAGGED = 'media-moderation-flagged',
  WORKFLOW_EXECUTION_COMPLETED = 'workflow-execution-completed',
  WORKFLOW_EXECUTION_FAILED = 'workflow-execution-failed',
  AGENT_RUN_COMPLETED = 'agent-run-completed',
  AGENT_RUN_FAILED = 'agent-run-failed',
  /** The live chat stream could not deliver an agent failure to the client. */
  AGENT_RUN_DELIVERY_FAILED = 'agent-run-delivery-failed',
  /** An agent run is waiting on a person's answer to its question. */
  AGENT_INPUT_REQUESTED = 'agent-input-requested',
  AGENT_REVIEW_CHANGED = 'agent-review-changed',
  AGENT_REVIEW_EXPIRED = 'agent-review-expired',
  /** A scheduled agent is waiting for credits and resumes after a top-up. */
  AGENT_PAUSED_LOW_CREDITS = 'agent-paused-low-credits',
  /** New replies to recently published posts landed in the social inbox. */
  SOCIAL_REPLIES_RECEIVED = 'social-replies-received',
  /** The organization's spendable credit balance fell below the alert threshold. */
  CREDITS_LOW = 'credits-low',
  /** A workflow review gate paused for human approval. */
  WORKFLOW_REVIEW_REQUESTED = 'workflow-review-requested',
  /** A teammate asked this member to review a Library asset (#9947). */
  ASSET_REVIEW_REQUESTED = 'asset-review-requested',
  /** A reviewer approved the asset this member asked them to review. */
  ASSET_REVIEW_APPROVED = 'asset-review-approved',
  /** A reviewer asked for changes on the asset this member asked them to review. */
  ASSET_REVIEW_CHANGES_REQUESTED = 'asset-review-changes-requested',
  /** A teammate tagged this member in a thread or task comment (#9947). */
  MENTIONED = 'mentioned',
  /** A teammate handed this member's agent a task to accept or decline (#9980). */
  AGENT_HANDOFF_RECEIVED = 'agent-handoff-received',
  /** A workflow reportDelivery node sent its report to the bell. */
  WORKFLOW_REPORT_DELIVERED = 'workflow-report-delivered',
  /** A scheduled trend summary is ready. */
  TREND_SUMMARY_READY = 'trend-summary-ready',
  /** A post is breaking out of the account's baseline: offer a remix of it. */
  BREAKOUT_REMIX_OFFERED = 'breakout-remix-offered',
  /** Passive drafts landed in Publishing > Approvals for review. */
  DRAFTS_READY_FOR_REVIEW = 'drafts-ready-for-review',
  /** An MCP tool call is waiting for approval. */
  MCP_APPROVAL_REQUESTED = 'mcp-approval-requested',
  /** Audit: a post moved between lifecycle states. */
  POST_LIFECYCLE_TRANSITION = 'post.lifecycle.transition',
  /** Audit: Brand OS export access and publication. */
  BRAND_OS_EXPORT_DOWNLOAD = 'brand_os.export.download',
  BRAND_OS_EXPORT_PUBLISH = 'brand_os.export.publish',
  BRAND_OS_EXPORT_REVOKE = 'brand_os.export.revoke',
  BRAND_OS_EXPORT_PUBLIC_READ = 'brand_os.export.public_read',
}

export enum ActivityStatus {
  PROCESSING = 'processing',
  COMPLETED = 'completed',
  FAILED = 'failed',
}

export enum ActivityEntityModel {
  INGREDIENT = 'Ingredient',
  POST = 'Post',
  ARTICLE = 'Article',
}
