import { createHash } from 'node:crypto';
import { withStoredBrandLimit } from '@api/collections/workflow-executions/services/run-brand-limit.util';
import { AGENT_CONVERSATION_WORKFLOW_IDS } from '@api/collections/workflows/services/agent-runtime-workflow-definitions';
import type {
  DelayResumeJobData,
  TriggerEvent,
} from '@api/collections/workflows/services/workflow-executor.types';
import { isProtectedSystemWorkflowMetadata } from '@api/collections/workflows/system-workflow.contract';
import type { RunSystemWorkflowInput } from '@api/collections/workflows/system-workflow-definition';
import { readModuleAccessDenial } from '@api/common/organization-modules/module-access-denial.util';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import {
  getOrganizationModuleExecutionContext,
  type OrganizationModuleExecutionContext,
  parseOrganizationModuleExecutionContext,
  runWithOrganizationModule,
} from '@api/common/organization-modules/organization-module-execution.context';
import {
  getActionOriginContext,
  sanitizeActionOriginContext,
} from '@api/index';
import { hasLiveJob, reserveIdempotentJob } from '@api/queues/idempotent-job';
import {
  ActionOrigin,
  type ActionOriginContext,
  type WorkflowExecutionStatus,
  WorkflowStatus,
} from '@genfeedai/contracts';
import type { OrganizationModuleId } from '@genfeedai/contracts/constants';
import type { WorkflowTriggerQueueOptions } from '@genfeedai/contracts/interfaces';
import {
  AGENT_TURN_QUEUE,
  PLATFORM_SYSTEM_WORKFLOW_QUEUE,
  SCHEDULED_PUBLISH_QUEUE,
  SystemWorkflowDispatchClass,
  WORKFLOW_BACKGROUND_QUEUE,
  WORKFLOW_EXECUTION_QUEUE,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { getFullBrandLimit } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';

export interface WorkflowExecutionJobData {
  actionContext?: ActionOriginContext;
  organizationModuleContext?: Readonly<OrganizationModuleExecutionContext>;
  type:
    | 'trigger'
    | 'delay-resume'
    | 'scheduled-fire'
    | 'scheduled-conversation-fire'
    | 'system-run';
  triggerEvent?: TriggerEvent;
  delayResumeData?: DelayResumeJobData;
  workflowId?: string;
  /** The `ScheduledConversation` a `scheduled-conversation-fire` job runs. */
  scheduledConversationId?: string;
  /** The organization that owns `scheduledConversationId`. */
  organizationId?: string;
  /**
   * Set only on trigger jobs queued before runs were keyed by delivery
   * (#14153): their executions have no idempotency key, so a redelivery
   * continues them by id.
   */
  priorExecutionIds?: string[];
  /**
   * The publishing provider a `SCHEDULED_PUBLISH` run delivers to. The worker
   * holds the run while that provider is at its own concurrency or rate
   * ceiling, so it must be known before the graph starts.
   */
  publishProvider?: string;
  systemRun?: {
    /**
     * Epoch ms after which an unstarted run is dropped at pickup. Set for
     * slot-keyed platform sweeps, where a run that waited longer than its
     * cycle is worthless and the next tick supersedes it (#5634).
     */
    expiresAt?: number;
    failureWorkflow?: SystemWorkflowFailureReference;
    input: Omit<RunSystemWorkflowInput, 'runtimeContext'>;
    priorExecution?: {
      executionId: string;
      status: WorkflowExecutionStatus;
      userId: string;
      workflowId: string;
      workflowLabel: string;
    };
  };
}

/**
 * What a `delay-resume` job returns when the run's module was refused before
 * anything ran: the run still waits, so its job id may be used again.
 */
export interface SkippedDelayResume {
  skippedModuleId: string;
}

interface SystemWorkflowFailureReference {
  canonicalId: string;
  inputValues?: Record<string, unknown>;
}

/** The dispatch choices a producer makes; the runner derives the rest. */
export type EnqueueSystemWorkflowOptions = Pick<
  QueueSystemWorkflowOptions,
  'dispatchClass' | 'expireAfterMs'
>;

export interface QueueSystemWorkflowOptions {
  attempts?: number;
  /**
   * Whether this dispatch is a direct user/agent-initiated turn
   * (`INTERACTIVE`, stays on `WORKFLOW_EXECUTION_QUEUE` — except the agent
   * conversation workflows, which get `AGENT_TURN_QUEUE`, #5622) or everything else
   * — worker crons, batch/background fan-out, polling reconciliation
   * (`BACKGROUND`, routes to `WORKFLOW_BACKGROUND_QUEUE`) — see #5271 — or
   * a scheduled-post sweep publish (`SCHEDULED_PUBLISH`, routes to
   * `SCHEDULED_PUBLISH_QUEUE`, #5890).
   * Required so a new producer cannot land without an explicit choice;
   * `check-workflow-dispatch-class.ts` also fails a producer that bypasses
   * this service to inject one of the routed queues directly.
   */
  dispatchClass: SystemWorkflowDispatchClass;
  delayMs?: number;
  /** Drop the run at pickup if it has not started within this many ms of queueing. */
  expireAfterMs?: number;
  failureWorkflow?: SystemWorkflowFailureReference;
  priorExecution?: NonNullable<
    NonNullable<WorkflowExecutionJobData['systemRun']>['priorExecution']
  >;
  /** Provider a `SCHEDULED_PUBLISH` run delivers to; see `WorkflowExecutionJobData`. */
  publishProvider?: string;
  /**
   * Route this job to `PLATFORM_SYSTEM_WORKFLOW_QUEUE` instead of
   * `dispatchClass`'s queue. Set for platform-cron sweep dispatches
   * (`PlatformWorkflowSchedulesService`), proactive agent-strategy turns, and
   * `workflow.for-each` children spawned from a platform-sweep workflow —
   * see #5162. Computed by `SystemWorkflowRunnerService` from the dispatch's
   * `source`, never set directly by a producer.
   *
   * BullMQ `priority` was considered and dropped (#5252 review): its rate
   * limiter is checked before priority is ever consulted, and an
   * already-active job is never evicted from a concurrency slot for a
   * higher-priority one that arrives later — so priority on a shared queue
   * only makes starvation *less likely*, and only for the producers that set
   * it. This queue was the one shared by ~40 unprioritized producers (worker
   * crons, batch generation, the clip factory, `workflow.for-each` fan-out);
   * `fetchNextJob.lua` pops the plain wait list before the `prioritized` set,
   * so giving only agent turns a priority would have made every one of those
   * other producers run *ahead* of them — the opposite of the intent. A
   * dedicated queue is the only fix that is correct for every producer
   * without auditing and annotating all of them. #5271 finished that audit
   * for every remaining producer via `dispatchClass` above.
   */
  usePlatformQueue?: boolean;
}

export interface WorkflowSchedulerUpsertInput {
  workflowId: string;
  cronExpression: string;
  timezone: string;
}

/**
 * Minimal workflow-row shape needed to decide whether its BullMQ job
 * scheduler should exist (upsert) or not (remove).
 */
export interface WorkflowSchedulerSyncRow {
  id: string;
  schedule?: string | null;
  timezone?: string | null;
  isScheduleEnabled?: boolean | null;
  isDeleted?: boolean | null;
  metadata?: unknown;
  status?: string | null;
}

/**
 * BullMQ Job Scheduler id for a workflow's cron schedule. One scheduler per
 * workflow: upserting the same id from any number of API replicas is
 * idempotent, so BullMQ guarantees exactly one delayed fire per tick.
 *
 * Keep the colon form shipped since #1109. Job Scheduler ids are not
 * validated like Job.add custom ids, and renaming forks a second
 * production scheduler for every enabled workflow.
 */
export function workflowSchedulerId(workflowId: string): string {
  return `workflow-schedule:${workflowId}`;
}

/**
 * BullMQ Job Scheduler id for a scheduled agent conversation. One scheduler per
 * row, so replicas upserting the same id converge on one fire per tick.
 */
function scheduledConversationSchedulerId(
  scheduledConversationId: string,
): string {
  return `scheduled-conversation:${scheduledConversationId}`;
}

interface ScheduledConversationSchedulerUpsertInput {
  cronExpression: string;
  organizationId: string;
  scheduledConversationId: string;
  timezone: string;
}

/**
 * States a freshly enqueued `system-run` job may legitimately be in right
 * after `add()` returns: still waiting for a worker, scheduled for a delayed
 * retry, already picked up by a worker within this same call, or — for a job
 * added with `priority > 0` — sitting in BullMQ's separate `prioritized` ZSET
 * (`getState` reads that set before the plain wait list; see
 * includes/getState.lua in the installed bullmq package). Anything else
 * (most importantly `completed`/`failed`) means `add()` silently handed back
 * a stale job instead of creating new work — see #5162.
 *
 * Also used by `hasClaimableSystemWorkflowJob` to answer the same question
 * later, for a `WorkflowExecution` that has been sitting `PENDING` — see
 * `PendingWorkflowExecutionReconcileService`.
 */
const CLAIMABLE_JOB_STATES = new Set<string>([
  'waiting',
  'delayed',
  'active',
  'prioritized',
]);

/**
 * States a freshly added `system-run` job may report right after `add()`.
 * The reservation guarantees `add()` created new work, so `completed` means
 * a worker already claimed and finished it within this call — a success, not
 * a silently reused stale job. `failed` is the same race: a non-transient
 * failure is terminal on its first attempt, so a fast worker can fail the job
 * before `getState` runs. The worker owns that outcome and records it on the
 * execution; the enqueue itself succeeded. `CLAIMABLE_JOB_STATES` stays
 * narrower because the PENDING-run reconcile must still treat a completed or
 * failed job as unclaimable.
 */
const ENQUEUED_JOB_STATES = new Set<string>([
  ...CLAIMABLE_JOB_STATES,
  'completed',
  'failed',
]);

function readSkippedModuleId(result: unknown): OrganizationModuleId | null {
  const { skippedModuleId } = (result ?? {}) as Partial<SkippedDelayResume>;
  return skippedModuleId ? (skippedModuleId as OrganizationModuleId) : null;
}

/** One resume job per run and node, however often it is asked for. */
function delayedResumeJobId(executionId: string, nodeId: string): string {
  const identity = createHash('sha256')
    .update(`${executionId}:${nodeId}`)
    .digest('hex')
    .slice(0, 32);
  return `workflow-delay-${identity}`;
}

function requireQueueJobId(
  jobId: string | undefined,
  operation: string,
): string {
  if (!jobId) {
    throw new Error(`BullMQ did not return a job id while ${operation}`);
  }
  return jobId;
}

// =============================================================================
// SERVICE
// =============================================================================

/**
 * Queue service for workflow execution jobs.
 *
 * Handles workflow entry jobs:
 * 1. `trigger` — Execute workflows in response to a trigger event
 * 2. `delay-resume` — Resume a paused workflow after a delay
 * 3. `scheduled-fire` — Execute one persisted scheduled workflow
 * 4. `system-run` — Resolve and execute one registered code-owned graph
 */
@Traced()
@Injectable()
export class WorkflowExecutionQueueService {
  private readonly logContext = 'WorkflowExecutionQueueService';

  constructor(
    @InjectQueue(WORKFLOW_EXECUTION_QUEUE)
    private readonly executionQueue: Queue<WorkflowExecutionJobData>,
    // Platform-cron sweep dispatches only — see `usePlatformQueue` on
    // `QueueSystemWorkflowOptions` and #5162.
    @InjectQueue(PLATFORM_SYSTEM_WORKFLOW_QUEUE)
    private readonly platformSystemWorkflowQueue: Queue<WorkflowExecutionJobData>,
    // Every `dispatchClass: BACKGROUND` producer that isn't platform-sourced
    // — see #5271.
    @InjectQueue(WORKFLOW_BACKGROUND_QUEUE)
    private readonly backgroundQueue: Queue<WorkflowExecutionJobData>,
    // Live agent-conversation turns only — see `AGENT_TURN_QUEUE` (#5622).
    @InjectQueue(AGENT_TURN_QUEUE)
    private readonly agentTurnQueue: Queue<WorkflowExecutionJobData>,
    // Scheduled-post sweep publishes only — see #5890.
    @InjectQueue(SCHEDULED_PUBLISH_QUEUE)
    private readonly scheduledPublishQueue: Queue<WorkflowExecutionJobData>,
    private readonly logger: LoggerService,
    private readonly moduleAccess: OrganizationModuleAccessService,
  ) {}

  /** Recheck current settings/subscription before a server-scoped queued attempt. */
  async runWithQueuedOrganizationModule<T>(
    data: WorkflowExecutionJobData,
    work: () => Promise<T>,
  ): Promise<T | undefined> {
    const organizationId =
      data.type === 'system-run'
        ? data.systemRun?.input.organizationId
        : data.type === 'trigger'
          ? data.triggerEvent?.organizationId
          : data.type === 'delay-resume'
            ? data.delayResumeData?.organizationId
            : undefined;
    const persistedContext = parseOrganizationModuleExecutionContext(
      data.organizationModuleContext,
      organizationId,
    );
    // Trigger matching executes user-authored Automation. Its producer's
    // Publishing/Library admission cannot grant access to that separate module.
    if (data.type === 'trigger' && !organizationId?.trim()) {
      throw new Error('Workflow trigger is missing its organization identity');
    }
    const context =
      data.type === 'trigger' && organizationId
        ? { organizationId, moduleId: 'automation' as const }
        : persistedContext;
    if (!context) return work();
    if (
      data.type === 'delay-resume' &&
      data.delayResumeData?.triggerEvent.organizationId !==
        context.organizationId
    ) {
      throw new Error('Invalid queued organization module execution context');
    }
    try {
      await this.moduleAccess.assertAccess(
        context.organizationId,
        context.moduleId,
      );
    } catch (error: unknown) {
      // An optional trigger must not fail the Publishing/Library operation
      // that emitted it. Unavailable policy (503) still fails closed visibly.
      if (data.type === 'trigger' && readModuleAccessDenial(error)) {
        this.logger.debug(
          `${this.logContext} skipped unavailable automation trigger`,
          {
            organizationId: context.organizationId,
            triggerType: data.triggerEvent?.type,
          },
        );
        return undefined;
      }
      throw error;
    }
    return runWithOrganizationModule(context, work);
  }

  private async captureOrganizationModule(organizationId: string) {
    const context = parseOrganizationModuleExecutionContext(
      getOrganizationModuleExecutionContext(),
      organizationId,
    );
    if (!context) return {};
    await this.moduleAccess.assertAccess(
      context.organizationId,
      context.moduleId,
    );
    return { organizationModuleContext: context };
  }

  /**
   * Queue a trigger event for processing.
   * The processor will find matching workflows and execute them.
   */
  async queueTriggerEvent(
    event: TriggerEvent,
    options: WorkflowTriggerQueueOptions = {},
  ): Promise<string> {
    const moduleContext = await this.captureOrganizationModule(
      event.organizationId,
    );
    const job = await this.executionQueue.add(
      'trigger',
      {
        actionContext: sanitizeActionOriginContext(getActionOriginContext()),
        triggerEvent: event,
        type: 'trigger',
        ...moduleContext,
      },
      {
        attempts: 1, // Triggers should not auto-retry at queue level
        ...(options.jobId ? { jobId: options.jobId } : {}),
        removeOnComplete: 200,
        removeOnFail: 100,
      },
    );

    this.logger.log(`${this.logContext} queued trigger event`, {
      jobId: job.id,
      organizationId: event.organizationId,
      triggerType: event.type,
    });

    return requireQueueJobId(job.id, 'queueing a workflow trigger');
  }

  async queueSystemWorkflow(
    input: Omit<RunSystemWorkflowInput, 'runtimeContext'>,
    jobId: string,
    options: QueueSystemWorkflowOptions,
  ): Promise<string> {
    // BullMQ's `add(name, data, { jobId })` silently no-ops when a job with
    // that id already exists in Redis, in ANY state — waiting/active/delayed
    // AND terminal completed/failed. It returns the existing job without
    // enqueueing new work and without throwing (#5162). `execution.id` (the
    // source of this jobId, `system-workflow-${execution.id}`) can be reused
    // across calls through WorkflowExecutionsService.createExecution's
    // idempotency-key upsert: a retried acceptance call with the same
    // idempotencyKey resolves to the SAME execution row, and therefore the
    // SAME jobId. If a prior BullMQ job under that id is still sitting in
    // Redis, the caller here previously got a false "queued" success while no
    // worker would ever pick the job up — the run stayed stuck with no error.
    // Always reserve the id first so a stale/terminal job is removed and a
    // fresh one can be added; an in-flight job under the same id is left
    // alone and reported back rather than silently swallowed.
    //
    // Platform-cron sweep dispatches (`usePlatformQueue`) reserve and add on
    // `PLATFORM_SYSTEM_WORKFLOW_QUEUE` instead of `dispatchClass`'s queue —
    // see #5162 and `QueueSystemWorkflowOptions`. Everything else routes by
    // `dispatchClass`: `SCHEDULED_PUBLISH` to `SCHEDULED_PUBLISH_QUEUE` (#5890),
    // `BACKGROUND` to `WORKFLOW_BACKGROUND_QUEUE`,
    // `INTERACTIVE` to `WORKFLOW_EXECUTION_QUEUE` (#5271), except live agent
    // conversation turns, which get `AGENT_TURN_QUEUE` (#5622).
    const moduleContext = await this.captureOrganizationModule(
      input.organizationId,
    );
    const targetQueue = this.resolveSystemWorkflowQueue(
      input.canonicalId,
      options,
    );
    const reservation = await reserveIdempotentJob(targetQueue, jobId);
    if (reservation.alreadyQueued) {
      this.logger.log(`${this.logContext} system workflow already queued`, {
        canonicalId: input.canonicalId,
        jobId,
        organizationId: input.organizationId,
        state: reservation.state,
      });
      return jobId;
    }
    const job = await targetQueue.add(
      'system-run',
      // The worker starts outside the request, so the job keeps its brands.
      withStoredBrandLimit<WorkflowExecutionJobData>(
        {
          actionContext: sanitizeActionOriginContext(getActionOriginContext()),
          systemRun: {
            ...(options.expireAfterMs !== undefined
              ? { expiresAt: Date.now() + options.expireAfterMs }
              : {}),
            ...(options.failureWorkflow
              ? { failureWorkflow: options.failureWorkflow }
              : {}),
            input,
            ...(options.priorExecution
              ? { priorExecution: options.priorExecution }
              : {}),
          },
          type: 'system-run',
          ...(options.publishProvider
            ? { publishProvider: options.publishProvider }
            : {}),
          ...moduleContext,
        },
        // Upkeep that an owner's stand-in may run covers every brand.
        input.canStandInForOwner ? undefined : getFullBrandLimit(),
      ),
      {
        attempts: options.attempts ?? 3,
        backoff: { delay: 5000, type: 'exponential' },
        ...(options.delayMs !== undefined ? { delay: options.delayMs } : {}),
        jobId,
        removeOnComplete: 200,
        removeOnFail: 100,
      },
    );
    const queuedJobId = requireQueueJobId(job.id, 'queueing a system workflow');

    // Fail loudly instead of silently: the reservation above should have
    // guaranteed a fresh add, so the resulting job must be claimable
    // (waiting/delayed), or already active/completed if a worker grabbed it
    // within this same call. Any other state means `add` still silently
    // reused an existing job and this run will never be picked up — surface
    // that immediately rather than letting the caller log a false "queued"
    // success.
    const resultingState = await job.getState().catch((error: unknown) => {
      this.logger.warn(
        `${this.logContext} could not verify system workflow job state after enqueue`,
        { canonicalId: input.canonicalId, error, jobId: queuedJobId },
      );
      return undefined;
    });
    if (resultingState === 'failed') {
      this.logger.warn(
        `${this.logContext} system workflow job failed before enqueue returned`,
        {
          canonicalId: input.canonicalId,
          failedReason: job.failedReason,
          jobId: queuedJobId,
          organizationId: input.organizationId,
        },
      );
    }
    if (resultingState && !ENQUEUED_JOB_STATES.has(resultingState)) {
      this.logger.error(
        `${this.logContext} system workflow job was not queued for pickup after enqueue — a worker will never claim it`,
        {
          canonicalId: input.canonicalId,
          jobId: queuedJobId,
          organizationId: input.organizationId,
          resultingState,
        },
      );
      throw new Error(
        `System workflow ${input.canonicalId} job ${queuedJobId} landed in unclaimable state "${resultingState}" after enqueue`,
      );
    }

    this.logger.log(`${this.logContext} queued system workflow`, {
      canonicalId: input.canonicalId,
      jobId: queuedJobId,
      organizationId: input.organizationId,
    });

    return queuedJobId;
  }

  /**
   * Queue the job that resumes a run after its delay. Asked again for the same
   * delay it changes nothing, whichever queue holds the first job: the wait is
   * neither repeated nor started over. Only a job that was skipped because its
   * module was refused gives its id back, once that module is available (#14819).
   */
  async queueDelayedResume(
    data: DelayResumeJobData,
    delayMs: number,
    queueName: string = WORKFLOW_EXECUTION_QUEUE,
  ): Promise<string> {
    const jobId = delayedResumeJobId(data.executionId, data.delayNodeId);
    for (const queue of this.systemWorkflowQueues()) {
      const job = await queue.getJob(jobId);
      if (!job) continue;
      const skippedModuleId = readSkippedModuleId(job.returnvalue);
      if (!skippedModuleId) return jobId;
      await this.moduleAccess.assertAccess(
        data.organizationId,
        skippedModuleId,
      );
      await job.remove();
    }
    return this.addResumeJob(data, delayMs, queueName);
  }

  /** Whether a job that will resume the run is still queued or running. */
  async hasLiveDelayedResume(
    executionId: string,
    delayNodeId: string,
  ): Promise<boolean> {
    const jobId = delayedResumeJobId(executionId, delayNodeId);
    for (const queue of this.systemWorkflowQueues()) {
      if (await hasLiveJob(queue, jobId)) return true;
    }
    return false;
  }

  private async addResumeJob(
    data: DelayResumeJobData,
    delayMs: number,
    queueName: string,
  ): Promise<string> {
    const moduleContext = await this.captureOrganizationModule(
      data.organizationId,
    );
    if (
      getOrganizationModuleExecutionContext() &&
      data.triggerEvent.organizationId !== data.organizationId
    ) {
      throw new Error('Invalid queued organization module execution context');
    }
    const queue = this.queueByName(queueName);
    const job = await queue.add(
      'delay-resume',
      {
        actionContext: sanitizeActionOriginContext(getActionOriginContext()),
        delayResumeData: data,
        type: 'delay-resume',
        ...moduleContext,
      },
      {
        attempts: 3,
        backoff: { delay: 5000, type: 'exponential' },
        delay: delayMs,
        jobId: delayedResumeJobId(data.executionId, data.delayNodeId),
        removeOnComplete: 200,
        removeOnFail: 100,
      },
    );

    this.logger.log(`${this.logContext} queued delay resume`, {
      delayMs,
      executionId: data.executionId,
      jobId: job.id,
      workflowId: data.workflowId,
    });

    return requireQueueJobId(job.id, 'queueing a delayed workflow resume');
  }

  /**
   * Resume a run whose step waits for something no job is timed for (#14337).
   * The step ran without finishing, so it carries no output and runs again.
   * A step may be woken more than once: a finished wake-up gives its job id
   * back, and one still queued or running stands for this one.
   */
  async queueWaitingNodeWakeUp(
    input: Pick<
      DelayResumeJobData,
      | 'executionId'
      | 'organizationId'
      | 'triggerEvent'
      | 'userId'
      | 'workflowId'
    > & { nodeId: string },
  ): Promise<void> {
    const { nodeId, ...run } = input;
    const reservation = await reserveIdempotentJob(
      this.executionQueue,
      delayedResumeJobId(run.executionId, nodeId),
    );
    if (reservation.alreadyQueued) return;
    await this.addResumeJob(
      {
        ...run,
        delayNodeId: nodeId,
        nodeOutputCache: {},
        remainingNodeIds: [],
      },
      0,
      WORKFLOW_EXECUTION_QUEUE,
    );
  }

  /**
   * Upsert the BullMQ Job Scheduler that fires a workflow's cron schedule.
   * Replica-safe: BullMQ keys the scheduler on its id, so concurrent upserts
   * from multiple producers converge on a single scheduler and one delayed job.
   */
  async upsertWorkflowScheduler(
    input: WorkflowSchedulerUpsertInput,
  ): Promise<void> {
    await this.executionQueue.upsertJobScheduler(
      workflowSchedulerId(input.workflowId),
      {
        pattern: input.cronExpression,
        tz: input.timezone,
      },
      {
        data: {
          actionContext: { origin: ActionOrigin.WORKFLOW },
          type: 'scheduled-fire',
          workflowId: input.workflowId,
        },
        name: 'scheduled-fire',
        opts: {
          attempts: 1, // Scheduled fires must not auto-retry (next tick covers it)
          removeOnComplete: 200,
          removeOnFail: 100,
        },
      },
    );

    this.logger.log(`${this.logContext} upserted workflow scheduler`, {
      cronExpression: input.cronExpression,
      timezone: input.timezone,
      workflowId: input.workflowId,
    });
  }

  /**
   * Remove the BullMQ Job Scheduler for a workflow. Idempotent.
   */
  async removeWorkflowScheduler(workflowId: string): Promise<void> {
    await this.executionQueue.removeJobScheduler(
      workflowSchedulerId(workflowId),
    );

    this.logger.log(`${this.logContext} removed workflow scheduler`, {
      workflowId,
    });
  }

  /**
   * Upsert the BullMQ Job Scheduler that fires a scheduled agent conversation.
   * The fire runs on this queue's `scheduled-conversation-fire` handler.
   */
  async upsertScheduledConversationScheduler(
    input: ScheduledConversationSchedulerUpsertInput,
  ): Promise<void> {
    await this.executionQueue.upsertJobScheduler(
      scheduledConversationSchedulerId(input.scheduledConversationId),
      {
        pattern: input.cronExpression,
        tz: input.timezone,
      },
      {
        data: {
          actionContext: { origin: ActionOrigin.WORKFLOW },
          organizationId: input.organizationId,
          scheduledConversationId: input.scheduledConversationId,
          type: 'scheduled-conversation-fire',
        },
        name: 'scheduled-conversation-fire',
        opts: {
          attempts: 1, // A missed fire is not retried: the next tick covers it
          removeOnComplete: 200,
          removeOnFail: 100,
        },
      },
    );

    this.logger.log(`${this.logContext} upserted conversation scheduler`, {
      cronExpression: input.cronExpression,
      scheduledConversationId: input.scheduledConversationId,
      timezone: input.timezone,
    });
  }

  /** Remove the job scheduler of a scheduled agent conversation. Idempotent. */
  async removeScheduledConversationScheduler(
    scheduledConversationId: string,
  ): Promise<void> {
    await this.executionQueue.removeJobScheduler(
      scheduledConversationSchedulerId(scheduledConversationId),
    );

    this.logger.log(`${this.logContext} removed conversation scheduler`, {
      scheduledConversationId,
    });
  }

  /**
   * Upsert or remove the job scheduler for one workflow row based on its
   * current schedule/enabled/status state. Never throws — scheduler sync is
   * best-effort and must not fail the surrounding write path.
   */
  async syncWorkflowScheduler(
    workflow: WorkflowSchedulerSyncRow,
  ): Promise<void> {
    const workflowId = workflow.id;

    try {
      if (isProtectedSystemWorkflowMetadata(workflow.metadata)) {
        await this.removeWorkflowScheduler(workflowId);
        return;
      }

      const isSchedulable =
        !workflow.isDeleted &&
        Boolean(workflow.schedule) &&
        workflow.isScheduleEnabled === true &&
        workflow.status === WorkflowStatus.ACTIVE;

      if (isSchedulable) {
        await this.upsertWorkflowScheduler({
          cronExpression: workflow.schedule as string,
          timezone: workflow.timezone || 'UTC',
          workflowId,
        });
      } else {
        await this.removeWorkflowScheduler(workflowId);
      }
    } catch (error) {
      this.logger.error(
        `${this.logContext} failed to sync workflow scheduler`,
        {
          error,
          workflowId,
        },
      );
    }
  }

  /**
   * Get pending jobs for a workflow.
   */
  async getPendingJobs(
    workflowId: string,
  ): Promise<Array<{ id: string; type: string; delay?: number }>> {
    const jobs = await this.executionQueue.getJobs([
      'waiting',
      'delayed',
      'active',
    ]);

    return jobs
      .filter((job) => {
        const data = job.data;
        if (data.type === 'trigger') {
          return false; // Triggers are org-wide, not workflow-specific
        }
        return data.delayResumeData?.workflowId === workflowId;
      })
      .flatMap((job) =>
        job.id ? [{ delay: job.delay, id: job.id, type: job.data.type }] : [],
      );
  }

  /**
   * Whether `jobId` (the deterministic `system-workflow-${executionId}` id a
   * `system-run` job is queued under) is still claimable by a worker on
   * any of the four queues a system workflow may have been routed to. Used by
   * `PendingWorkflowExecutionReconcileService` (#5162) to tell a merely slow
   * run from one that was queued but will never be picked up — no job at
   * all, or one sitting in a terminal `completed`/`failed` state while its
   * `WorkflowExecution` row is still `PENDING`.
   */
  async hasClaimableSystemWorkflowJob(jobId: string): Promise<boolean> {
    for (const queue of this.systemWorkflowQueues()) {
      const job = await queue.getJob(jobId);
      if (!job) continue;
      const state = await job.getState();
      if (CLAIMABLE_JOB_STATES.has(state)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Withdraws `jobId` if no worker has started it, so a run the caller is about
   * to be told has failed (#5622) cannot still execute later — an agent turn can
   * carry side effects, and the user's next step is to resend it.
   *
   * - `started`: a worker owns the job (`active`, or it took the lock between
   *   the state read and `remove()`). Left alone: it is about to run or running.
   * - `removed`: it was waiting/delayed/prioritized and is now gone.
   * - `absent`: no job in any claimable state (never queued, or terminal).
   */
  async withdrawUnstartedSystemWorkflowJob(
    jobId: string,
  ): Promise<'absent' | 'removed' | 'started'> {
    for (const queue of this.systemWorkflowQueues()) {
      const job = await queue.getJob(jobId);
      if (!job) continue;
      const state = await job.getState();
      if (state === 'active') return 'started';
      if (!CLAIMABLE_JOB_STATES.has(state)) continue;
      try {
        await job.remove();
        return 'removed';
      } catch (error: unknown) {
        this.logger.warn(
          `${this.logContext} could not withdraw an unstarted system workflow job`,
          { error, jobId, state },
        );
        return 'started';
      }
    }
    return 'absent';
  }

  private systemWorkflowQueues(): Array<Queue<WorkflowExecutionJobData>> {
    return [
      this.executionQueue,
      this.agentTurnQueue,
      this.platformSystemWorkflowQueue,
      this.backgroundQueue,
      this.scheduledPublishQueue,
    ];
  }

  private queueByName(queueName: string): Queue<WorkflowExecutionJobData> {
    switch (queueName) {
      case PLATFORM_SYSTEM_WORKFLOW_QUEUE:
        return this.platformSystemWorkflowQueue;
      case WORKFLOW_BACKGROUND_QUEUE:
        return this.backgroundQueue;
      case AGENT_TURN_QUEUE:
        return this.agentTurnQueue;
      case SCHEDULED_PUBLISH_QUEUE:
        return this.scheduledPublishQueue;
      default:
        return this.executionQueue;
    }
  }

  private resolveSystemWorkflowQueue(
    canonicalId: string,
    options: QueueSystemWorkflowOptions,
  ): Queue<WorkflowExecutionJobData> {
    if (options.usePlatformQueue) return this.platformSystemWorkflowQueue;
    if (options.dispatchClass === SystemWorkflowDispatchClass.BACKGROUND) {
      return this.backgroundQueue;
    }
    if (
      options.dispatchClass === SystemWorkflowDispatchClass.SCHEDULED_PUBLISH
    ) {
      return this.scheduledPublishQueue;
    }
    return AGENT_CONVERSATION_WORKFLOW_IDS.includes(canonicalId)
      ? this.agentTurnQueue
      : this.executionQueue;
  }
}
