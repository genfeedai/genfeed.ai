/**
 * Canonical BullMQ queue names shared by producers (api) and consumers
 * (workers). The string values are wire-level contracts persisted in Redis
 * job keys — never change a value without draining the queue first.
 */

export const DEFAULT_QUEUE = 'default';
export const EVENT_PURCHASE_QUEUE = 'event-purchase';

export const CONTEXT_EMBEDDING_QUEUE = 'context-embedding';

export const WORKFLOW_EXECUTION_QUEUE = 'workflow-execution';
/**
 * Platform-originated system-workflow work: platform-cron sweep dispatches
 * (`PlatformWorkflowSchedulesService`: proactive-agent-strategies,
 * analytics-sync, content-loop-autopilot), the proactive agent-strategy turns
 * they trigger, and `workflow.for-each` children spawned from one of those
 * workflows. Split from `WORKFLOW_EXECUTION_QUEUE` in #5162: that queue's
 * rate limiter is checked before job priority is ever consulted, and an
 * already-active job is never evicted from a concurrency slot for a
 * higher-priority one that arrives later — so priority on a shared queue
 * only makes starvation *less likely*, never impossible, and (per #5252
 * review) actively inverts intent once most producers on that queue carry no
 * priority at all. A dedicated queue, with its own concurrency and limiter,
 * is what makes platform-originated work structurally unable to consume the
 * budget an interactive agent turn depends on.
 */
export const PLATFORM_SYSTEM_WORKFLOW_QUEUE = 'platform-system-workflow';
/**
 * Every non-user/agent-initiated `SystemWorkflowRunnerService.enqueueWorkflow`
 * / `WorkflowExecutionQueueService.queueSystemWorkflow` producer that is not
 * one of the three platform-cron sweep workflows already routed to
 * `PLATFORM_SYSTEM_WORKFLOW_QUEUE` (#5162): worker crons, batch generation,
 * the clip factory, other `workflow.for-each` fan-out, RSS/social
 * ingestion, lifecycle emails, and friends (#5271). One
 * queue for all of them, not per-domain queues — every producer declares its
 * `SystemWorkflowDispatchClass` (`INTERACTIVE` or `BACKGROUND`) as a required
 * option, so a new producer that omits it fails to compile.
 */
export const WORKFLOW_BACKGROUND_QUEUE = 'workflow-background';
/**
 * Live agent-conversation turns (`agent.turn.execute`,
 * `agent.thread.ui-action`, `agent.thread.input-response`): the only work a
 * user is actively watching a spinner for. Split from
 * `WORKFLOW_EXECUTION_QUEUE` in #5622 after a legacy ~110k-job backlog there
 * (drained at that queue's 20 jobs/minute limiter) left every new turn waiting
 * days behind it. A queue that nothing else produces to cannot be backlogged by
 * an unrelated producer, and it carries no rate limiter — the 20/min cap was
 * sized for sweep traffic, not for interactive turns.
 */
export const AGENT_TURN_QUEUE = 'agent-turn';
/**
 * Scheduled-post publishing from the 15-minute sweep
 * (`ScheduledPostWorkflowQueueService`, `source === 'scheduled_sweep'`, #5890).
 * Split from `WORKFLOW_BACKGROUND_QUEUE`, whose 60 jobs/minute limiter is shared
 * by ~40 unrelated producers (lifecycle emails, cron fan-out, RSS and social
 * ingestion, batch generation, clip factory): a burst from any of them delayed
 * due posts. Only the sweep produces to this queue, so nothing else can consume
 * the budget a due post depends on.
 */
export const SCHEDULED_PUBLISH_QUEUE = 'scheduled-publish';

export const NOTIFICATION_DELIVERY_QUEUE = 'notification-delivery';

/**
 * One job per connected credential whose access token is about to expire. The
 * hourly `credential-token-refresh` sweep reads the credentials from the
 * database and enqueues them; this queue only adds retries and a concurrency
 * limit, so losing its Redis state costs at most one hourly tick.
 */
export const CREDENTIAL_REFRESH_QUEUE = 'credential-refresh';
export const WEBHOOK_CLIENT_QUEUE = 'webhook-client';

export const HEYGEN_POLL_QUEUE = 'heygen-poll';
export const REPLICATE_POLL_QUEUE = 'replicate-poll';
/**
 * Durable finalization of authenticated Replicate webhook callbacks.
 * The API validates signatures synchronously and enqueues here instead of
 * running un-durable in-process `setImmediate` work, so a deploy or crash
 * cannot drop a signed completion or failure callback.
 */
export const REPLICATE_WEBHOOK_QUEUE = 'replicate-webhook';
/** Resumes accepted Higgsfield video requests after the submitting process is gone. */
export const HIGGSFIELD_POLL_QUEUE = 'higgsfield-poll';
/** Resumes accepted Voyager video jobs after the submitting process is gone. */
export const VOYAGER_POLL_QUEUE = 'voyager-poll';
export const VIDEO_PROVIDER_POLL_QUEUE = 'video-provider-poll';
/**
 * Durable background execution and polling for image generation requests.
 * The API validates inputs, reserves credits, and creates the initial
 * PROCESSING placeholder synchronously, then enqueues execution here instead
 * of running long-lived 180-600s in-process promises.
 */
export const IMAGE_GENERATION_QUEUE = 'image-generation';
export const CREDIT_DEDUCTION_QUEUE = 'credit-deduction';
export const ACCOUNT_GENERATION_QUEUE = 'account-generation';

/** Per-asset media perception (#4879): frames, OCR, transcript and scene
 * description, persisted once per asset hash off the publish request path. */
export const MEDIA_PERCEPTION_QUEUE = 'media-perception';
/** Moderation classifier (#4880) over perceived frames, transcript and OCR. */
export const MEDIA_MODERATION_QUEUE = 'media-moderation';
/** Brand vision checks (#6727): OCR and logo or product placement of a branded
 * visual by a cold-start-tolerant vision model, off the generation request. */
export const BRAND_VISION_QUEUE = 'brand-vision';

/** Review batch rewrites (#5365): up to 100 sequential LLM rewrites run off the
 * request path, with per-item credit settlement and progress. */
export const TURBO_REWRITE_QUEUE = 'turbo-rewrite';

/**
 * Terminal events of files-service video jobs (#10881). The files service
 * enqueues one when a job completes or fails for good, and a worker settles
 * the ingredient. Redis pub/sub kept no message, so an event published while no
 * API task was subscribed (every deploy rolls tasks) left the ingredient
 * waiting for the stuck-job cron; a queued event waits until a consumer takes it.
 */
export const VIDEO_COMPLETION_QUEUE = 'video-completion';

/**
 * Instagram comments whose private reply was held back by a rule's cooldown or
 * reply limit (#15258). One delayed job per rule and comment tries again when
 * the bot may answer that person.
 */
export const INSTAGRAM_COMMENT_DM_QUEUE = 'instagram-comment-dm';

export const ALL_QUEUE_NAMES = [
  CONTEXT_EMBEDDING_QUEUE,
  ACCOUNT_GENERATION_QUEUE,
  DEFAULT_QUEUE,
  EVENT_PURCHASE_QUEUE,
  WORKFLOW_EXECUTION_QUEUE,
  PLATFORM_SYSTEM_WORKFLOW_QUEUE,
  WORKFLOW_BACKGROUND_QUEUE,
  AGENT_TURN_QUEUE,
  SCHEDULED_PUBLISH_QUEUE,
  NOTIFICATION_DELIVERY_QUEUE,
  CREDENTIAL_REFRESH_QUEUE,
  WEBHOOK_CLIENT_QUEUE,
  HEYGEN_POLL_QUEUE,
  REPLICATE_POLL_QUEUE,
  REPLICATE_WEBHOOK_QUEUE,
  HIGGSFIELD_POLL_QUEUE,
  VOYAGER_POLL_QUEUE,
  VIDEO_PROVIDER_POLL_QUEUE,
  IMAGE_GENERATION_QUEUE,
  CREDIT_DEDUCTION_QUEUE,
  MEDIA_PERCEPTION_QUEUE,
  MEDIA_MODERATION_QUEUE,
  BRAND_VISION_QUEUE,
  TURBO_REWRITE_QUEUE,
  VIDEO_COMPLETION_QUEUE,
  INSTAGRAM_COMMENT_DM_QUEUE,
] as const;

export type QueueName = (typeof ALL_QUEUE_NAMES)[number];

/**
 * Contract queues that have a producer but no registered BullMQ consumer.
 *
 * `default` is the only one. `QueueService.add` and `QueueService.dispatch` both
 * fall back to it, and `queue-diagnostics.controller.ts` probes it, so jobs keep
 * arriving — but no `@Processor(DEFAULT_QUEUE)` exists in the workers runtime, so
 * they sit in `waiting` forever. `pattern-extraction-queue-repair` exists because
 * of exactly that: work misrouted into `default` and stranded.
 *
 * That gap latched `genfeed-production-queues-oldest-waiting` into ALARM on
 * 2026-08-10 against a ~69-day-old job. The aggregate `OldestWaitingAgeSeconds`
 * metric takes the MAX across every queue, so one permanently stranded queue
 * pinned the alarm and it could never return to OK — and an alarm that cannot
 * return to OK can never notify about a *real* backlog again.
 *
 * Unconsumed queues are therefore excluded from the aggregate alert metrics and
 * from per-queue breach alerting, and published per-queue instead so the gap
 * stays visible on the dashboard rather than disappearing.
 *
 * Delete an entry the moment its processor lands.
 * `queue-consumer-coverage.spec.ts` fails if this list drifts from the
 * processors actually registered in the workers runtime.
 */
export const UNCONSUMED_QUEUE_NAMES = [DEFAULT_QUEUE] as const;

const UNCONSUMED_QUEUE_NAME_SET: ReadonlySet<string> = new Set(
  UNCONSUMED_QUEUE_NAMES,
);

/**
 * Queues a worker actually drains. These are the ones whose backlog and waiting
 * age describe an operational problem, so they alone feed the aggregate alarm
 * metrics.
 */
export const CONSUMED_QUEUE_NAMES: readonly QueueName[] =
  ALL_QUEUE_NAMES.filter((name) => !UNCONSUMED_QUEUE_NAME_SET.has(name));

export function hasQueueConsumer(queueName: string): boolean {
  return !UNCONSUMED_QUEUE_NAME_SET.has(queueName);
}

export const LLM_COST_SETTLEMENT_QUEUE = 'llm-cost-settlement';

/** Protected media derivatives; the API produces and workers render. */
export const MEDIA_DELIVERY_QUEUE = 'media-delivery';

export const BRAND_RELOCATION_QUEUE = 'brand-relocation';

/**
 * Queue behind every code-owned platform schedule. The name is a wire-level
 * contract: bootstrap reconciliation removes only the scheduler ids it knows.
 * The API also enqueues on it to run a platform task once, on demand.
 */
export const PLATFORM_SCHEDULE_QUEUE = 'system-sweeps';

/**
 * Queue for the two per-minute publishing sweeps (due posts, thread comments).
 * They were on `system-sweeps` behind every other platform task, whose
 * processor runs one job at a time, so a post waited for whichever hourly
 * task held the processor at that minute (36 s at 12:00 UTC on 2026-11-26).
 * Like `system-sweeps`, it is not a contract queue in `ALL_QUEUE_NAMES`.
 */
export const PUBLISH_SWEEP_QUEUE = 'publish-sweeps';

/** Platform tasks that re-import provider model prices into the pricing snapshot. */
export const PROVIDER_PRICE_SYNC_TASKS = {
  fal: 'fal-model-discovery',
  higgsfield: 'higgsfield-model-discovery',
  replicate: 'replicate-model-discovery',
} as const;

export type ProviderPriceSyncProvider = keyof typeof PROVIDER_PRICE_SYNC_TASKS;
