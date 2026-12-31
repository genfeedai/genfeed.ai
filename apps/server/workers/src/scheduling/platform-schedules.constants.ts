import { PROVIDER_PRICE_SYNC_TASKS } from '@genfeedai/contracts/queue';
import { AGENT_SIGNUP_CLEANUP_SCHEDULE } from '@workers/crons/agent-signup-cleanup/agent-signup-cleanup.constants';
import { AVATAR_TWIN_TRACKING_SCHEDULE } from '@workers/crons/avatar-twins/cron.avatar-twins.service';
import { BRANDED_DISPATCH_RECOVERY_SCHEDULE } from '@workers/crons/branded-dispatch-recovery/branded-dispatch-recovery.constants';
import { CREATOR_SUBSCRIPTION_RENEWAL_SCHEDULE } from '@workers/crons/credits/creator-subscription-renewal.constants';
import { LIFETIME_DEAL_CREDIT_GRANT_SCHEDULE } from '@workers/crons/credits/lifetime-deal-credit-grant.constants';
import { USAGE_WEEK_RESET_SCHEDULE } from '@workers/crons/credits/usage-week-reset.constants';
import { MEDIA_DELIVERY_RECOVERY_SCHEDULE } from '@workers/crons/media-delivery-recovery/media-delivery-recovery.constants';
import { MEDIA_PERCEPTION_SWEEP_SCHEDULE } from '@workers/crons/media-perception/media-perception.constants';
import { NEWSLETTER_SENDS_SCHEDULE } from '@workers/crons/newsletter-sends/cron.newsletter-sends.service';
import { NOTIFICATION_RETENTION_SCHEDULE } from '@workers/crons/notification-retention/notification-retention.constants';
import { OAUTH_CLIENT_CLEANUP_SCHEDULE } from '@workers/crons/oauth-client-cleanup/oauth-client-cleanup.constants';
import { OUTLIER_WEEKLY_READ_SCHEDULE } from '@workers/crons/outlier-library/outlier-library-read.constants';
import { TRANSCRIPT_PURGE_SCHEDULE } from '@workers/crons/transcript-purge/transcript-purge.constants';
import { VIDEO_RETENTION_SCHEDULE } from '@workers/crons/video-retention/video-retention.constants';
import { X_REPLY_WATCH_SCHEDULE } from '@workers/crons/x-replies/x-reply-watch.constants';
import { YOUTUBE_DATA_RETENTION_SCHEDULE } from '@workers/crons/youtube-data/youtube-data-retention.constants';
import type { Job } from 'bullmq';

/**
 * One code-owned catalog for deployment-global recurring work.
 *
 * Customer-owned schedules remain database-backed Workflow records and fire on
 * the workflow-execution queue. Platform schedules are reviewed code and fire
 * on this dedicated queue. Both domains use BullMQ Job Schedulers; neither may
 * use process-local Nest timers.
 *
 * The queue name (`PLATFORM_SCHEDULE_QUEUE`) lives in `@genfeedai/contracts/queue`
 * as a wire-level contract shared with the API.
 */
export const PLATFORM_SCHEDULED_TASKS = {
  EDITOR_RENDER_BACKLOG_PUBLISH: 'editor-render-backlog-publish',
  AGENT_SIGNUP_CLEANUP: 'agent-signup-cleanup',
  ADMIN_WEEKLY_RECAP: 'admin-weekly-recap',
  CONTEXT_EMBEDDING_SWEEP: 'context-embedding-sweep',
  KNOWLEDGE_CONFLICT_SWEEP: 'knowledge-conflict-sweep',
  BRAND_RELOCATION_RECOVERY: 'brand-relocation-recovery',
  PROACTIVE_AGENT_STRATEGIES: 'proactive-agent-strategies',
  ANALYTICS_DAILY_BRIEF: 'analytics-daily-brief',
  ANALYTICS_COLLECT: 'analytics-collect',
  ANALYTICS_SYNC: 'analytics-sync',
  BRANDED_DISPATCH_RECOVERY: 'branded-dispatch-recovery',
  CONTENT_LEARNING_RECONCILE: 'content-learning-reconcile',
  CONTENT_LEARNING_RETENTION: 'content-learning-retention',
  CONTENT_LOOP_AUTOPILOT: 'content-loop-autopilot',
  TURBO_RUN_CREDIT_SETTLEMENT_RECONCILE:
    'turbo-run-credit-settlement-reconcile',
  TURBO_RUN_RECONCILE: 'turbo-run-reconcile',
  TURBO_PROJECT_RECONCILE: 'turbo-project-reconcile',
  UNFINISHED_TEXT_RUN_RECONCILE: 'unfinished-text-run-reconcile',
  BEATAPI_MODEL_DISCOVERY: 'beatapi-model-discovery',
  CREATOR_SUBSCRIPTION_RENEWAL: 'creator-subscription-renewal',
  ORGANIC_SEARCH_SYNC: 'organic-search-sync',
  CHANNEL_HISTORY: 'channel-history',
  CREDENTIAL_TOKEN_REFRESH: 'credential-token-refresh',
  CRUN_TASK_RECONCILE: 'crun-task-reconcile',
  CRUN_CONTRACT_SYNC: 'crun-contract-sync',
  EDITOR_RENDER_RECONCILE: 'editor-render-reconcile',
  FAL_MODEL_DISCOVERY: PROVIDER_PRICE_SYNC_TASKS.fal,
  HIGGSFIELD_MODEL_DISCOVERY: PROVIDER_PRICE_SYNC_TASKS.higgsfield,
  LIFETIME_DEAL_CREDIT_GRANT: 'lifetime-deal-credit-grant',
  PROVIDER_BALANCE_CHECK: 'provider-balance-check',
  USAGE_WEEK_RESET: 'usage-week-reset',
  GLOBAL_TRENDS_REFRESH: 'global-trends-refresh',
  INGREDIENT_METADATA_REFRESH: 'ingredient-metadata-refresh',
  INGREDIENT_PROCESSING_RECONCILE: 'ingredient-processing-reconcile',
  LIFECYCLE_EMAILS: 'lifecycle-emails',
  LISTENING_TOPIC_COLLECTION: 'listening-topic-collection',
  MEDIA_DELIVERY_RECOVERY: 'media-delivery-recovery',
  MEDIA_PERCEPTION_SWEEP: 'media-perception-sweep',
  MODEL_DEPRECATION: 'model-deprecation',
  NEWSLETTER_SENDS: 'newsletter-sends',
  NOTIFICATION_DELIVERY_RECOVERY: 'notification-delivery-recovery',
  NOTIFICATION_RETENTION: 'notification-retention',
  OAUTH_CLIENT_CLEANUP: 'oauth-client-cleanup',
  OPENROUTER_MODEL_DISCOVERY: 'openrouter-model-discovery',
  OUTLIER_LIBRARY_READ: 'outlier-library-read',
  PATTERN_EXTRACTION: 'pattern-extraction',
  PENDING_WORKFLOW_EXECUTION_RECONCILE: 'pending-workflow-execution-reconcile',
  POSTS_FOLLOW_UPS: 'posts-follow-ups',
  POSTS_MANUAL_POST_REMINDERS: 'posts-manual-post-reminders',
  POSTS_PREPARE: 'posts-prepare',
  POSTS_PUBLISH: 'posts-publish',
  POSTS_QUALITY_CHECK: 'posts-quality-check',
  POSTS_THREAD_COMMENTS: 'posts-thread-comments',
  QUEUE_METRICS_PUBLISH: 'queue-metrics-publish',
  RAW_CUT_CLIP_RECONCILE: 'raw-cut-clip-reconcile',
  REFERRAL_REWARD_SETTLEMENT: 'referral-reward-settlement',
  REPLICATE_MODEL_DISCOVERY: PROVIDER_PRICE_SYNC_TASKS.replicate,
  REVIEW_GATE_TIMEOUT: 'review-gate-timeout',
  RSS_AUTOPOST: 'rss-autopost',
  SOCIAL_SOURCE_OWN_ACCOUNT_RESYNC: 'social-source-own-account-resync',
  STREAK_MAINTENANCE: 'streak-maintenance',
  TIKTOK_STATUS: 'tiktok-status',
  TRANSCRIPT_PURGE: 'transcript-purge',
  VIDEO_RETENTION: 'video-retention',
  WORKFLOW_ARTIFACT_CLEANUP: 'workflow-artifact-cleanup',
  WORKFLOW_EXECUTION_PURGE: 'workflow-execution-purge',
  WORKFLOW_CONTINUATION_RECONCILE: 'workflow-continuation-reconcile',
  WORKSPACE_TASK_ROLLUP_RECOVERY: 'workspace-task-rollup-recovery',
  YOUTUBE_DATA_RETENTION: 'youtube-data-retention',
  AGENT_TRANSFER_RECOVERY: 'agent-transfer-recovery',
  AGENT_EVENT_WAITS: 'agent-event-waits',
  WORKFLOW_DELAY_RECOVERY: 'workflow-delay-recovery',
  X_MENTION_SUBSCRIPTION: 'x-mention-subscription',
  X_REPLY_WATCH: 'x-reply-watch',
  AVATAR_TWIN_TRACKING: 'avatar-twin-tracking',
  EXTERNAL_VOICE_CATALOG_SYNC: 'external-voice-catalog-sync',
  YOUTUBE_MESSAGES: 'youtube-messages',
  YOUTUBE_STATUS: 'youtube-status',
} as const;

export type PlatformScheduledTaskName =
  (typeof PLATFORM_SCHEDULED_TASKS)[keyof typeof PLATFORM_SCHEDULED_TASKS];

export type PlatformTaskHandler = (job: Job) => Promise<unknown>;

export type PlatformSchedule = {
  pattern: string;
  timezone: 'UTC';
};

/**
 * Tasks that fire every hour, or every few hours, each have a minute of their
 * own, off the hour. Customer schedules mostly fire on the hour, and one worker
 * process runs both: together they starved it until database connections timed
 * out (#14293).
 */
export const PLATFORM_SCHEDULE_CATALOG = {
  // Mondays 06:00 UTC: the week that just ended is complete and the operator's
  // day has not started. Mails the platform recap to the platform operators.
  [PLATFORM_SCHEDULED_TASKS.ADMIN_WEEKLY_RECAP]: {
    pattern: '0 6 * * 1',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.CONTEXT_EMBEDDING_SWEEP]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.KNOWLEDGE_CONFLICT_SWEEP]: {
    pattern: '*/5 * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.BRAND_RELOCATION_RECOVERY]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.CRUN_TASK_RECONCILE]: {
    pattern: '*/5 * * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.CRUN_CONTRACT_SYNC]: {
    pattern: '10 3 * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.CONTENT_LEARNING_RECONCILE]: {
    pattern: '*/5 * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.CONTENT_LEARNING_RETENTION]: {
    pattern: '20 3 * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.PROACTIVE_AGENT_STRATEGIES]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  // Collects metrics from the platforms for every organization with a published
  // post whose collection is due (#11097); X posts are due every half hour.
  [PLATFORM_SCHEDULED_TASKS.ANALYTICS_DAILY_BRIEF]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.ANALYTICS_COLLECT]: {
    pattern: '8,38 * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.ANALYTICS_SYNC]: {
    pattern: '48 */6 * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.CONTENT_LOOP_AUTOPILOT]: {
    pattern: '0 8 * * *',
    timezone: 'UTC',
  },
  // Finds the organizations with lifecycle deliveries, recaps, credit or trial
  // notices, or product signals due, and queues one run for each. Idle
  // organizations get none.
  [PLATFORM_SCHEDULED_TASKS.LIFECYCLE_EMAILS]: {
    pattern: '13 * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.TURBO_RUN_CREDIT_SETTLEMENT_RECONCILE]: {
    pattern: '*/5 * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.TURBO_RUN_RECONCILE]: {
    pattern: '*/5 * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.TURBO_PROJECT_RECONCILE]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.ORGANIC_SEARCH_SYNC]: {
    pattern: '25 9 * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.CHANNEL_HISTORY]: {
    pattern: '55 23 * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.CREDENTIAL_TOKEN_REFRESH]: {
    pattern: '3 * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.EDITOR_RENDER_RECONCILE]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  // Daily, so a model a provider launches is listed for review the next
  // morning; "Fetch now" (`provider-model-fetch`) covers the same day.
  [PLATFORM_SCHEDULED_TASKS.FAL_MODEL_DISCOVERY]: {
    pattern: '0 7 * * *',
    timezone: 'UTC',
  },
  // Daily, an hour after fal (see FAL_MODEL_DISCOVERY). Reads only the public
  // docs catalog, so it needs no key.
  [PLATFORM_SCHEDULED_TASKS.HIGGSFIELD_MODEL_DISCOVERY]: {
    pattern: '0 8 * * *',
    timezone: 'UTC',
  },
  // Daily, after Higgsfield (see HIGGSFIELD_MODEL_DISCOVERY). Both read a
  // public list, so neither needs a key.
  [PLATFORM_SCHEDULED_TASKS.BEATAPI_MODEL_DISCOVERY]: {
    pattern: '0 9 * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.OPENROUTER_MODEL_DISCOVERY]: {
    pattern: '30 9 * * *',
    timezone: 'UTC',
  },
  // Monthly periods; a 15-minute cadence charges close to the period end.
  [PLATFORM_SCHEDULED_TASKS.CREATOR_SUBSCRIPTION_RENEWAL]: {
    pattern: CREATOR_SUBSCRIPTION_RENEWAL_SCHEDULE,
    timezone: 'UTC',
  },
  // A seat's grant falls due once a month, so an hourly sweep lands it
  // within the hour.
  [PLATFORM_SCHEDULED_TASKS.LIFETIME_DEAL_CREDIT_GRANT]: {
    pattern: LIFETIME_DEAL_CREDIT_GRANT_SCHEDULE,
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.PROVIDER_BALANCE_CHECK]: {
    pattern: '47 * * * *',
    timezone: 'UTC',
  },
  // Every 5 minutes: customers see the time their weekly usage resets.
  [PLATFORM_SCHEDULED_TASKS.USAGE_WEEK_RESET]: {
    pattern: USAGE_WEEK_RESET_SCHEDULE,
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.GLOBAL_TRENDS_REFRESH]: {
    pattern: '0 15 0 * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.INGREDIENT_METADATA_REFRESH]: {
    pattern: '43 */6 * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.UNFINISHED_TEXT_RUN_RECONCILE]: {
    pattern: '27 * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.INGREDIENT_PROCESSING_RECONCILE]: {
    pattern: '*/10 * * * *',
    timezone: 'UTC',
  },
  // Daily, after the own-account resync and the outlier library read.
  [PLATFORM_SCHEDULED_TASKS.LISTENING_TOPIC_COLLECTION]: {
    pattern: '50 4 * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.MEDIA_DELIVERY_RECOVERY]: {
    pattern: MEDIA_DELIVERY_RECOVERY_SCHEDULE,
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.MEDIA_PERCEPTION_SWEEP]: {
    pattern: MEDIA_PERCEPTION_SWEEP_SCHEDULE,
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.MODEL_DEPRECATION]: {
    pattern: '0 3 * * 0',
    timezone: 'UTC',
  },
  // Claims due sends and delivers bounded batches; a send stays locked while
  // one worker holds it, so ticks never overlap on the same send.
  [PLATFORM_SCHEDULED_TASKS.NEWSLETTER_SENDS]: {
    pattern: NEWSLETTER_SENDS_SCHEDULE,
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.NOTIFICATION_DELIVERY_RECOVERY]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  // Deletes notification inbox items, deliveries and events past their
  // retention window; nothing else ever removes them (#10384).
  [PLATFORM_SCHEDULED_TASKS.NOTIFICATION_RETENTION]: {
    pattern: NOTIFICATION_RETENTION_SCHEDULE,
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.BRANDED_DISPATCH_RECOVERY]: {
    pattern: BRANDED_DISPATCH_RECOVERY_SCHEDULE,
    timezone: 'UTC',
  },
  // Deletes agent-registered workspaces nobody paid for in time (#6760).
  [PLATFORM_SCHEDULED_TASKS.AGENT_SIGNUP_CLEANUP]: {
    pattern: AGENT_SIGNUP_CLEANUP_SCHEDULE,
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.OAUTH_CLIENT_CLEANUP]: {
    pattern: OAUTH_CLIENT_CLEANUP_SCHEDULE,
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.PATTERN_EXTRACTION]: {
    pattern: '0 2 * * *',
    timezone: 'UTC',
  },
  // Bounded-failure backstop for a `PENDING` system-workflow run no worker
  // ever claimed — see #5162. This is a global reconcile, not a per-org
  // dispatch: it scans for stuck rows, it does not enqueue one per org.
  [PLATFORM_SCHEDULED_TASKS.PENDING_WORKFLOW_EXECUTION_RECONCILE]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  // Uploads the media of posts due in the next few minutes (Instagram only for
  // now), so the publish at the due time is one provider call. It fires on
  // `publish-sweeps`.
  [PLATFORM_SCHEDULED_TASKS.POSTS_PREPARE]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  // The sweep only finds due posts and enqueues one job each (the publish runs
  // on the dedicated `scheduled-publish` queue), so a per-minute tick is one
  // indexed query per page of due posts. It fires on `publish-sweeps`.
  [PLATFORM_SCHEDULED_TASKS.POSTS_PUBLISH]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  // Reminds the owner about posts they must publish by hand (X refused a
  // quote). Reminders are hourly, so a 15 minute sweep is early enough.
  [PLATFORM_SCHEDULED_TASKS.POSTS_MANUAL_POST_REMINDERS]: {
    pattern: '*/15 * * * *',
    timezone: 'UTC',
  },
  // Looks once, for free, at posts that are scheduled or waiting for approval.
  // It runs on `system-sweeps`, so it never takes a slot from the publish sweeps.
  [PLATFORM_SCHEDULED_TASKS.POSTS_QUALITY_CHECK]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  // A creator can park a comment one minute behind its post, so this sweep
  // runs far more often than the publish sweep it follows.
  [PLATFORM_SCHEDULED_TASKS.POSTS_THREAD_COMMENTS]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  // A quote, repost, reshare or Story promotion goes out when its source is
  // live and its reviewed time has come, so it is checked every minute.
  [PLATFORM_SCHEDULED_TASKS.POSTS_FOLLOW_UPS]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  // The hosted render service starts from zero on this number, so the interval
  // is part of how long a first export waits.
  [PLATFORM_SCHEDULED_TASKS.EDITOR_RENDER_BACKLOG_PUBLISH]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.QUEUE_METRICS_PUBLISH]: {
    pattern: '*/5 * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.RAW_CUT_CLIP_RECONCILE]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.REFERRAL_REWARD_SETTLEMENT]: {
    pattern: '*/5 * * * *',
    timezone: 'UTC',
  },
  // Daily, an hour before fal (see FAL_MODEL_DISCOVERY).
  [PLATFORM_SCHEDULED_TASKS.REPLICATE_MODEL_DISCOVERY]: {
    pattern: '0 6 * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.REVIEW_GATE_TIMEOUT]: {
    pattern: '*/15 * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.RSS_AUTOPOST]: {
    pattern: '*/15 * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.SOCIAL_SOURCE_OWN_ACCOUNT_RESYNC]: {
    pattern: '18 * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.OUTLIER_LIBRARY_READ]: {
    pattern: OUTLIER_WEEKLY_READ_SCHEDULE,
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.STREAK_MAINTENANCE]: {
    pattern: '30 0 * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.TIKTOK_STATUS]: {
    pattern: '*/5 * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.TRANSCRIPT_PURGE]: {
    pattern: TRANSCRIPT_PURGE_SCHEDULE,
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.YOUTUBE_DATA_RETENTION]: {
    pattern: YOUTUBE_DATA_RETENTION_SCHEDULE,
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.VIDEO_RETENTION]: {
    pattern: VIDEO_RETENTION_SCHEDULE,
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.WORKFLOW_ARTIFACT_CLEANUP]: {
    pattern: '17 * * * *',
    timezone: 'UTC',
  },
  // Bulk-deletes finished background runs past their purgeAt. Each run deletes
  // up to 50,000 rows, so the 1.2M-row backlog drains in a few hours.
  [PLATFORM_SCHEDULED_TASKS.WORKFLOW_EXECUTION_PURGE]: {
    pattern: '*/15 * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.WORKFLOW_CONTINUATION_RECONCILE]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  // Durable backstop for workspace-task rollups whose terminal event was lost
  // or whose lease holder failed; the 10-minute lease is the retry backoff.
  [PLATFORM_SCHEDULED_TASKS.WORKSPACE_TASK_ROLLUP_RECOVERY]: {
    pattern: '*/2 * * * *',
    timezone: 'UTC',
  },
  // Durable backstop for agent hand-offs whose child stopped but whose result
  // never reached the master (a lost event, or a render that never reported).
  [PLATFORM_SCHEDULED_TASKS.AGENT_TRANSFER_RECOVERY]: {
    pattern: '*/5 * * * *',
    timezone: 'UTC',
  },
  // Resumes the workflow runs whose event waits for an agent's credits. A tick
  // with nothing waiting is one indexed read.
  [PLATFORM_SCHEDULED_TASKS.AGENT_EVENT_WAITS]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  // Resumes the workflow runs whose delay ended without a job to resume them.
  [PLATFORM_SCHEDULED_TASKS.WORKFLOW_DELAY_RECOVERY]: {
    pattern: '* * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.X_MENTION_SUBSCRIPTION]: {
    // Every 15 minutes, off the hour so it misses the hourly sweeps.
    pattern: '7,22,37,52 * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.X_REPLY_WATCH]: {
    pattern: X_REPLY_WATCH_SCHEDULE,
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.AVATAR_TWIN_TRACKING]: {
    pattern: AVATAR_TWIN_TRACKING_SCHEDULE,
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.EXTERNAL_VOICE_CATALOG_SYNC]: {
    pattern: '53 */12 * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.YOUTUBE_MESSAGES]: {
    pattern: '28 * * * *',
    timezone: 'UTC',
  },
  [PLATFORM_SCHEDULED_TASKS.YOUTUBE_STATUS]: {
    pattern: '0 1 * * *',
    timezone: 'UTC',
  },
} satisfies Record<PlatformScheduledTaskName, PlatformSchedule>;

/**
 * Tasks that fire on `PUBLISH_SWEEP_QUEUE` instead of `system-sweeps`. A due
 * post must not wait behind unrelated platform tasks for the processor, so the
 * per-minute publishing sweeps have a queue and a processor of their own.
 */
export const PUBLISH_SWEEP_TASKS = [
  PLATFORM_SCHEDULED_TASKS.POSTS_PREPARE,
  PLATFORM_SCHEDULED_TASKS.POSTS_PUBLISH,
  PLATFORM_SCHEDULED_TASKS.POSTS_THREAD_COMMENTS,
  PLATFORM_SCHEDULED_TASKS.POSTS_FOLLOW_UPS,
] as const;

export type PublishSweepTaskName = (typeof PUBLISH_SWEEP_TASKS)[number];

export type SystemSweepTaskName = Exclude<
  PlatformScheduledTaskName,
  PublishSweepTaskName
>;

export function isPublishSweepTask(
  value: string,
): value is PublishSweepTaskName {
  return (PUBLISH_SWEEP_TASKS as readonly string[]).includes(value);
}

export const RETIRED_SYSTEM_SWEEP_SCHEDULER_IDS = new Set([
  'batch-credit-settlement-reconcile-sweep',
  'batch-generation-reconcile-sweep',
  'engagement-triggers-sweep',
  'posts-publish-sweep',
  'review-gate-timeout-sweep',
  'rss-autopost-sweep',
  'streak-maintenance-sweep',
  'tiktok-status-sweep',
  'transcript-purge-sweep',
  'workflow-artifact-cleanup-sweep',
  'workflow-continuation-reconcile-sweep',
  'youtube-messages-sweep',
  'youtube-status-sweep',
]);

export function platformSchedulerId(
  taskName: PlatformScheduledTaskName,
): string {
  return `platform:${taskName}`;
}

export function isPlatformScheduledTaskName(
  value: string,
): value is PlatformScheduledTaskName {
  return Object.hasOwn(PLATFORM_SCHEDULE_CATALOG, value);
}
