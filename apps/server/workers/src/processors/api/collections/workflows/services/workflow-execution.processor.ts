import { ScheduledConversationRunnerService } from '@api/collections/scheduled-conversations/services/scheduled-conversation-runner.service';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import {
  WorkflowExecutionJobData,
  WorkflowExecutionQueueService,
} from '@api/collections/workflows/services/workflow-execution-queue.service';
import {
  DelayResumeJobData,
  WorkflowExecutorService,
} from '@api/collections/workflows/services/workflow-executor.service';
import { isRevokedWorkflowActorMessage } from '@api/collections/workflows/services/workflow-resume-actor.util';
import { WorkflowSchedulerService } from '@api/collections/workflows/services/workflow-scheduler.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { runWithActionOrigin } from '@api/index';
import { ActionOrigin, WorkflowExecutionStatus } from '@genfeedai/contracts';
import { WORKFLOW_EXECUTION_QUEUE } from '@genfeedai/contracts/queue';
import { withLongJobWorkerOptions } from '@libs/jobs/bullmq-worker-lock.options';
import { LoggerService } from '@libs/logger/logger.service';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { isExpectedPublishRefusal } from '@workers/monitoring/workflow-failure-fingerprint';
import { agentTurnStopReason } from '@workers/processors/api/collections/workflows/services/agent-turn-stop-reason.util';
import { isLostPublishClaim } from '@workers/processors/api/collections/workflows/services/lost-publish-claim.util';
import {
  type ModuleAccessDenial,
  readModuleAccessDenial,
} from '@workers/processors/api/collections/workflows/services/module-access-denial.util';
import {
  isRetryableSystemRunError,
  toTerminalSystemRunError,
} from '@workers/processors/api/collections/workflows/services/system-run-retry.util';
import { DelayedError, Job, UnrecoverableError } from 'bullmq';

/**
 * BullMQ processor for workflow execution jobs.
 *
 * Handles:
 * - `trigger` jobs: delegates to WorkflowExecutorService.handleTriggerEvent
 * - `delay-resume` jobs: delegates to WorkflowExecutorService.resumeAfterDelay
 * - `scheduled-fire` jobs (produced by BullMQ Job Schedulers): delegates to
 *   WorkflowSchedulerService.executeScheduledWorkflow
 * - `scheduled-conversation-fire` jobs (one Job Scheduler per scheduled agent
 *   conversation): delegates to
 *   ScheduledConversationRunnerService.executeScheduledFire
 * - `system-run` jobs: executes one code-owned graph through the same engine
 *
 * When a workflow execution encounters a delay node, the executor returns
 * delay metadata. This processor detects it and schedules a new delayed job
 * via WorkflowExecutionQueueService.
 */
@Processor(
  WORKFLOW_EXECUTION_QUEUE,
  withLongJobWorkerOptions({
    concurrency: 10,
    limiter: { duration: 60000, max: 120 },
  }),
)
export class WorkflowExecutionProcessor extends WorkerHost {
  // protected so PlatformSystemWorkflowProcessor can shadow it with its own
  // value — every inherited method here logs through `this.logContext`.
  // Explicit `string` annotation: without it TS narrows the field to the
  // literal type "WorkflowExecutionProcessor", and a subclass shadowing it
  // with a different literal (PlatformSystemWorkflowProcessor) fails to
  // type-check as an invalid override (#5252 review — caught by `tsc`, not
  // the swc/webpack build, which is why type-check must run separately).
  protected readonly logContext: string = 'WorkflowExecutionProcessor';

  constructor(
    protected readonly logger: LoggerService,
    private readonly executorService: WorkflowExecutorService,
    private readonly queueService: WorkflowExecutionQueueService,
    private readonly schedulerService: WorkflowSchedulerService,
    private readonly systemWorkflowRunner: SystemWorkflowRunnerService,
    private readonly workflowExecutions: WorkflowExecutionsService,
    private readonly scheduledConversationRunner: ScheduledConversationRunnerService,
  ) {
    super();
  }

  async process(
    job: Job<WorkflowExecutionJobData>,
    token?: string,
  ): Promise<unknown> {
    return runWithActionOrigin(
      job.data.actionContext ?? { origin: ActionOrigin.WORKFLOW },
      async () => {
        const startedAt = new Date();
        const result = await this.processWithActionOrigin(job);
        if (token) {
          await this.delayWhileClaimsAreHeld(job, token, result, startedAt);
        }
        return result;
      },
    );
  }

  /**
   * A worker that died mid-node still holds that node's claim when its job is
   * redelivered, so the pass defers the node and leaves the run RUNNING with
   * nothing to revisit it. Keep the job and run it again once the lease has
   * expired and the node can be reclaimed (#14153).
   */
  private async delayWhileClaimsAreHeld(
    job: Job<WorkflowExecutionJobData>,
    token: string,
    result: unknown,
    passStartedAt: Date,
  ): Promise<void> {
    const { delayResumeData, systemRun, triggerEvent, type } = job.data;
    const organizationId =
      systemRun?.input.organizationId ??
      triggerEvent?.organizationId ??
      delayResumeData?.organizationId;
    if (!organizationId) return;

    const outcome = result as {
      executionId?: string;
      results?: Array<{ executionId: string; status: string }>;
      status?: string;
    };
    const runs = outcome.results ?? [outcome];
    const expiries: number[] = [];
    for (const { executionId, status } of runs) {
      if (status !== WorkflowExecutionStatus.RUNNING || !executionId) continue;
      const expiry = await this.executorService.findHeldClaimExpiry({
        executionId,
        liveAt: passStartedAt,
        organizationId,
      });
      if (expiry) expiries.push(expiry.getTime());
    }
    if (expiries.length === 0) return;

    // The next pass continues these runs only: a workflow activated in the
    // meantime must not join an event that already happened.
    if (type === 'trigger') {
      await job.updateData({
        ...job.data,
        priorExecutionIds: runs.flatMap((run) => run.executionId ?? []),
      });
    }
    const resumeAt = Math.max(Math.min(...expiries), Date.now()) + 1000;
    this.logger.warn(
      `${this.logContext} delaying job until a held node claim expires`,
      { jobId: job.id, organizationId, resumeAt: new Date(resumeAt) },
    );
    await job.moveToDelayed(resumeAt, token);
    throw new DelayedError();
  }

  private async processWithActionOrigin(
    job: Job<WorkflowExecutionJobData>,
  ): Promise<unknown> {
    const { data } = job;

    this.logger.log(`${this.logContext} processing job`, {
      jobId: job.id,
      jobName: job.name,
      type: data.type,
    });

    try {
      switch (data.type) {
        case 'trigger':
          return await this.queueService.runWithQueuedOrganizationModule(
            job.data,
            () => this.processTrigger(job),
          );

        case 'delay-resume':
          return await this.queueService.runWithQueuedOrganizationModule(
            job.data,
            () => this.processDelayResume(job),
          );

        case 'scheduled-fire':
          return await this.queueService.runWithQueuedOrganizationModule(
            job.data,
            () => this.processScheduledFire(job),
          );

        case 'scheduled-conversation-fire':
          return await this.processScheduledConversationFire(job);

        case 'system-run':
          return await this.processSystemRun(job);

        default:
          throw new Error(`Unknown workflow execution job type: ${data.type}`);
      }
    } catch (error: unknown) {
      this.logger.error(`${this.logContext} job failed`, error, {
        jobId: job.id,
        type: data.type,
      });
      throw error;
    }
  }

  private async processSystemRun(
    job: Job<WorkflowExecutionJobData>,
  ): Promise<unknown> {
    const systemRun = job.data.systemRun;
    if (!systemRun) {
      throw new Error('System workflow job missing registered workflow input');
    }
    const expired = await this.dropIfExpiredBeforePickup(job, systemRun);
    if (expired) return expired;
    let hasStarted = false;
    try {
      return await this.queueService.runWithQueuedOrganizationModule(
        job.data,
        () =>
          this.systemWorkflowRunner.runWithRegisteredWorkflowModule(
            systemRun.input,
            () => {
              hasStarted = true;
              return this.executeSystemRun(job, systemRun);
            },
          ),
      );
    } catch (failure: unknown) {
      // The module gate refused before any node ran: not a workflow failure.
      const denial = hasStarted ? null : readModuleAccessDenial(failure);
      if (denial) return this.skipModuleDeniedRun(job, systemRun, denial);
      // Only a transient failure is worth another attempt; anything else fails
      // once instead of multiplying load on a shared queue (#5633).
      const error = isRetryableSystemRunError(failure)
        ? failure
        : toTerminalSystemRunError(failure);
      const attempts = Math.max(job.opts.attempts ?? 1, 1);
      // An UnrecoverableError never gets another attempt, whatever `attempts`
      // says, so the failure workflow must run now or never.
      const isTerminalAttempt =
        error instanceof UnrecoverableError ||
        (job.attemptsMade ?? 0) + 1 >= attempts;
      if (!isTerminalAttempt) {
        throw error;
      }
      // Old jobs may predate a fixed failure payload. Registered code-owned
      // compensation also takes precedence over an editable queued payload.
      const failureWorkflow =
        this.systemWorkflowRunner.getRegisteredFailureWorkflow(
          systemRun.input,
        ) ?? systemRun.failureWorkflow;
      if (!failureWorkflow) throw error;
      try {
        await this.systemWorkflowRunner.runWorkflow({
          actionType: failureWorkflow.canonicalId,
          canonicalId: failureWorkflow.canonicalId,
          inputValues: {
            ...failureWorkflow.inputValues,
            // Terminal compensation receives the actual server error, never a queued override.
            workflowError:
              error instanceof Error ? error.message : String(error),
          },
          metadata: {
            failedCanonicalId: systemRun.input.canonicalId,
            failedJobId: job.id,
          },
          organizationId: systemRun.input.organizationId,
          idempotencyKey: this.buildDeliveryKey(job, 'queued-system-failure'),
          source: `workflow-failure:${systemRun.input.canonicalId}`,
          userId: systemRun.input.userId,
        });
      } catch (compensationError: unknown) {
        const doubleFailure = new AggregateError(
          [error, compensationError],
          `System workflow ${systemRun.input.canonicalId} and registered failure workflow ${failureWorkflow.canonicalId} both failed`,
        );
        await this.settleAfterCompensationFailure(
          job,
          systemRun.input,
          failureWorkflow.canonicalId,
          error,
          doubleFailure,
        );
        throw toTerminalSystemRunError(doubleFailure);
      }
      if (isExpectedPublishRefusal(error)) {
        // The claim refused on purpose (a policy hold, or an approval already
        // invalidated or settled) and the compensation recorded that on the
        // post. It is a handled outcome, not a workflow fault: the job
        // completes, so it is neither retried nor reported as a failed job.
        this.logger.warn(
          `${this.logContext} scheduled publish refused by its claim`,
          {
            canonicalId: systemRun.input.canonicalId,
            jobId: job.id,
            organizationId: systemRun.input.organizationId,
            reason: error instanceof Error ? error.message : String(error),
          },
        );
        return {
          reason: 'publish_refused',
          status: WorkflowExecutionStatus.FAILED,
        };
      }
      throw error;
    }
  }

  /**
   * An organization without the module (no subscription, or not released) is
   * refused by the gate before the graph starts. Retrying cannot change that,
   * and compensation would report a failure that did not happen, so the run is
   * recorded as skipped with its classification and its pending row cancelled.
   */
  private async skipModuleDeniedRun(
    job: Job<WorkflowExecutionJobData>,
    systemRun: NonNullable<WorkflowExecutionJobData['systemRun']>,
    denial: ModuleAccessDenial,
  ): Promise<{ executionId?: string; status: WorkflowExecutionStatus }> {
    const { priorExecution } = systemRun;
    if (priorExecution?.status === WorkflowExecutionStatus.PENDING) {
      await this.workflowExecutions.cancelExecution(
        priorExecution.executionId,
        systemRun.input.organizationId,
      );
    }
    this.logger.warn(
      `${this.logContext} skipped module-denied system workflow`,
      {
        canonicalId: systemRun.input.canonicalId,
        denialCode: denial.code,
        executionId: priorExecution?.executionId,
        jobId: job.id,
        moduleId: denial.moduleId,
        organizationId: systemRun.input.organizationId,
      },
    );
    return {
      executionId: priorExecution?.executionId,
      status: WorkflowExecutionStatus.CANCELLED,
    };
  }

  /**
   * A sweep run that waited in the queue past its expiry is superseded by the
   * next tick, so it is dropped instead of executed (#5634). Only a run that
   * never started is dropped: a retry, a stalled re-pickup or a resumed run
   * keeps going. A producer that queues straight from a cron has no execution
   * row yet, so there is nothing to cancel.
   */
  private async dropIfExpiredBeforePickup(
    job: Job<WorkflowExecutionJobData>,
    systemRun: NonNullable<WorkflowExecutionJobData['systemRun']>,
  ): Promise<{
    executionId?: string;
    status: WorkflowExecutionStatus;
  } | null> {
    const { expiresAt, priorExecution } = systemRun;
    if (
      expiresAt === undefined ||
      Date.now() <= expiresAt ||
      (job.attemptsMade ?? 0) > 0 ||
      (job.attemptsStarted ?? 1) > 1
    ) {
      return null;
    }
    if (
      priorExecution &&
      priorExecution.status !== WorkflowExecutionStatus.PENDING
    ) {
      return null;
    }
    if (priorExecution) {
      await this.workflowExecutions.cancelExecution(
        priorExecution.executionId,
        systemRun.input.organizationId,
      );
    }
    this.logger.warn(`${this.logContext} dropped expired system workflow`, {
      canonicalId: systemRun.input.canonicalId,
      executionId: priorExecution?.executionId,
      jobId: job.id,
      organizationId: systemRun.input.organizationId,
    });
    return {
      executionId: priorExecution?.executionId,
      status: WorkflowExecutionStatus.CANCELLED,
    };
  }

  /**
   * The workflow and its compensation both failed, so nothing marked the owned
   * record terminal. The registered last resort does, and the double failure
   * is reported once whatever happens (#6655).
   */
  private async settleAfterCompensationFailure(
    job: Job<WorkflowExecutionJobData>,
    input: NonNullable<WorkflowExecutionJobData['systemRun']>['input'],
    failureCanonicalId: string,
    workflowError: unknown,
    doubleFailure: AggregateError,
  ): Promise<void> {
    let isSettled = false;
    try {
      isSettled = await this.systemWorkflowRunner.terminalFailures.settle(
        input,
        workflowError instanceof Error
          ? workflowError.message
          : String(workflowError),
      );
    } catch (settleError: unknown) {
      this.logger.error(
        `${this.logContext} terminal failure settlement failed`,
        settleError,
        { canonicalId: input.canonicalId, jobId: job.id },
      );
    }
    this.logger.error(
      `${this.logContext} workflow and failure workflow both failed`,
      doubleFailure,
      {
        canonicalId: input.canonicalId,
        failureCanonicalId,
        isSettled,
        jobId: job.id,
        organizationId: input.organizationId,
      },
    );
  }

  private async executeSystemRun(
    job: Job<WorkflowExecutionJobData>,
    systemRun: NonNullable<WorkflowExecutionJobData['systemRun']>,
  ): Promise<unknown> {
    const prior = systemRun.priorExecution;
    const result = prior
      ? await this.continuePriorSystemRun(systemRun, prior)
      : await this.systemWorkflowRunner.startWorkflow({
          ...systemRun.input,
          idempotencyKey:
            systemRun.input.idempotencyKey ??
            this.buildDeliveryKey(job, 'queued-system-run'),
        });
    try {
      await job.updateData({
        ...job.data,
        systemRun: {
          ...systemRun,
          priorExecution: {
            ...(result.execution._delayJobData
              ? { delayResumeData: result.execution._delayJobData }
              : {}),
            executionId: result.provenance.executionId,
            status: result.execution.status,
            userId: result.userId,
            workflowId: result.provenance.workflowId,
            workflowLabel: result.provenance.workflowLabel,
          },
        },
      });
    } catch (error: unknown) {
      this.logger.warn(
        `${this.logContext} failed to persist prior system execution`,
        {
          error,
          executionId: result.provenance.executionId,
          jobId: job.id,
        },
      );
    }
    if (
      result.execution.status === WorkflowExecutionStatus.FAILED &&
      isRevokedWorkflowActorMessage(result.execution.error)
    ) {
      // The executor refused on purpose and already recorded the reason on the
      // execution row. Retrying cannot restore the member, and compensation
      // would report a failure that did not happen.
      this.logger.warn(
        `${this.logContext} skipped system workflow whose recorded actor lost organization access`,
        {
          canonicalId: systemRun.input.canonicalId,
          executionId: result.provenance.executionId,
          jobId: job.id,
          organizationId: systemRun.input.organizationId,
        },
      );
      return {
        executionId: result.provenance.executionId,
        status: result.execution.status,
        workflowId: result.provenance.workflowId,
      };
    }
    const stopReason = agentTurnStopReason(
      systemRun.input.canonicalId,
      result.execution.error,
    );
    if (
      result.execution.status === WorkflowExecutionStatus.FAILED &&
      stopReason
    ) {
      // The fail node recorded the reason. Keep the failed execution while the user corrects it.
      this.logger.warn(
        `${this.logContext} agent turn stopped for ${stopReason}`,
        {
          canonicalId: systemRun.input.canonicalId,
          executionId: result.provenance.executionId,
          jobId: job.id,
          organizationId: systemRun.input.organizationId,
        },
      );
      return {
        executionId: result.provenance.executionId,
        status: result.execution.status,
        workflowId: result.provenance.workflowId,
      };
    }
    if (
      result.execution.status === WorkflowExecutionStatus.FAILED &&
      isLostPublishClaim(systemRun.input.canonicalId, result.execution.error)
    ) {
      // Another run holds this approval's lease and publishes the post. Failing
      // here would run the compensation against a post that run still owns.
      this.logger.warn(
        `${this.logContext} skipped scheduled publish claimed by another run`,
        {
          canonicalId: systemRun.input.canonicalId,
          executionId: result.provenance.executionId,
          jobId: job.id,
          organizationId: systemRun.input.organizationId,
        },
      );
      return {
        executionId: result.provenance.executionId,
        status: result.execution.status,
        workflowId: result.provenance.workflowId,
      };
    }
    if (result.execution.status === WorkflowExecutionStatus.FAILED) {
      throw new Error(
        result.execution.error ??
          `System workflow ${systemRun.input.canonicalId} failed`,
      );
    }
    if (result.execution.status === WorkflowExecutionStatus.CANCELLED) {
      throw new Error(
        `System workflow ${systemRun.input.canonicalId} was cancelled`,
      );
    }
    if (result.execution._delayJobData) {
      await this.queueService.queueDelayedResume(
        result.execution._delayJobData,
        this.calculateDelayMs(result.execution._delayJobData),
        job.queueName,
      );
    }
    return {
      executionId: result.provenance.executionId,
      status: result.execution.status,
      workflowId: result.provenance.workflowId,
    };
  }

  private async continuePriorSystemRun(
    systemRun: NonNullable<WorkflowExecutionJobData['systemRun']>,
    prior: NonNullable<
      NonNullable<WorkflowExecutionJobData['systemRun']>['priorExecution']
    >,
  ): Promise<{
    execution: Awaited<
      ReturnType<WorkflowExecutorService['continueExistingExecution']>
    >;
    provenance: {
      executionId: string;
      workflowId: string;
      workflowLabel: string;
    };
    userId: string;
  }> {
    // A run recorded as running is waiting on something that will resume it,
    // unless a node claim was left behind by a worker that died.
    const isSettledOrWaiting =
      prior.status === WorkflowExecutionStatus.COMPLETED ||
      (prior.status === WorkflowExecutionStatus.RUNNING &&
        !(await this.executorService.findHeldClaimExpiry({
          executionId: prior.executionId,
          organizationId: systemRun.input.organizationId,
        })));
    if (isSettledOrWaiting) {
      return {
        execution: {
          completedAt:
            prior.status === WorkflowExecutionStatus.COMPLETED
              ? new Date()
              : undefined,
          executionId: prior.executionId,
          nodeResults: [],
          startedAt: new Date(),
          status: prior.status,
          totalCreditsUsed: 0,
          workflowId: prior.workflowId,
          ...(prior.delayResumeData
            ? { _delayJobData: prior.delayResumeData }
            : {}),
        },
        provenance: {
          executionId: prior.executionId,
          workflowId: prior.workflowId,
          workflowLabel: prior.workflowLabel,
        },
        userId: prior.userId,
      };
    }

    const execution = await this.executorService.continueExistingExecution(
      prior.executionId,
      {
        data: systemRun.input.inputValues ?? {},
        organizationId: systemRun.input.organizationId,
        platform: 'system-workflow',
        type: 'manual',
        userId: prior.userId,
      },
    );
    return {
      execution,
      provenance: {
        executionId: prior.executionId,
        workflowId: execution.workflowId,
        workflowLabel: prior.workflowLabel,
      },
      userId: prior.userId,
    };
  }

  /**
   * Identifies one queued job across all of its deliveries. Job ids restart
   * when Redis is flushed and custom ids are reused, so the creation time is
   * part of the identity.
   */
  private buildDeliveryKey(
    job: Job<WorkflowExecutionJobData>,
    scope: 'queued-system-failure' | 'queued-system-run' | 'queued-trigger',
  ): string {
    return `${scope}:${job.queueName}:${job.id}:${job.timestamp}`;
  }

  /**
   * Process a trigger event: find matching workflows and execute them.
   * If any execution pauses for a delay, schedule the resume job.
   */
  private async processTrigger(
    job: Job<WorkflowExecutionJobData>,
  ): Promise<unknown> {
    const { triggerEvent, priorExecutionIds } = job.data;
    if (!triggerEvent) {
      throw new Error('Trigger job missing triggerEvent data');
    }

    // A job delayed for a held node claim, or queued before runs were keyed by
    // delivery, names its runs: continue those instead of fanning out again.
    if (Array.isArray(priorExecutionIds) && priorExecutionIds.length > 0) {
      this.logger.warn(
        `${this.logContext} continuing prior executions on redelivery (no new trigger fan-out)`,
        {
          attemptsMade: job.attemptsMade,
          jobId: job.id,
          priorExecutionIds,
        },
      );

      const continued: Array<{
        executionId: string;
        status: string;
        workflowId: string;
      }> = [];
      for (const executionId of priorExecutionIds) {
        const result = await this.executorService.continueExistingExecution(
          executionId,
          triggerEvent,
        );
        continued.push(result);
      }

      for (const result of continued) {
        const delayData = (result as unknown as Record<string, unknown>)
          ._delayJobData as DelayResumeJobData | undefined;
        if (delayData) {
          const delayMs = this.calculateDelayMs(delayData);
          await this.queueService.queueDelayedResume(
            delayData,
            delayMs,
            job.queueName,
          );
        }
      }

      return {
        continuedOnRetry: true,
        executionCount: continued.length,
        priorExecutionIds,
        results: continued.map((r) => ({
          executionId: r.executionId,
          status: r.status,
          workflowId: r.workflowId,
        })),
      };
    }

    // A redelivered job (retry, stall or worker crash) continues the runs it
    // already started instead of repeating their side effects (#2359, #14153).
    const results = await this.executorService.handleTriggerEvent(
      triggerEvent,
      {
        idempotencyKeyPrefix: this.buildDeliveryKey(job, 'queued-trigger'),
      },
    );

    // Check for delay pauses — schedule resume jobs
    for (const result of results) {
      // The executor attaches _delayJobData when execution pauses at a delay node
      const delayData = (result as unknown as Record<string, unknown>)
        ._delayJobData as DelayResumeJobData | undefined;

      if (delayData) {
        const delayMs = this.calculateDelayMs(delayData);
        await this.queueService.queueDelayedResume(
          delayData,
          delayMs,
          job.queueName,
        );

        this.logger.log(
          `${this.logContext} scheduled delay resume for workflow ${delayData.workflowId}`,
          {
            delayMs,
            executionId: delayData.executionId,
          },
        );
      }
    }

    this.logger.log(`${this.logContext} trigger processed`, {
      executionCount: results.length,
      jobId: job.id,
      triggerType: triggerEvent.type,
    });

    return {
      executionCount: results.length,
      results: results.map((r) => ({
        executionId: r.executionId,
        status: r.status,
        workflowId: r.workflowId,
      })),
    };
  }

  /**
   * Process a delay resume: continue workflow execution from where it paused.
   */
  private async processDelayResume(
    job: Job<WorkflowExecutionJobData>,
  ): Promise<unknown> {
    const { delayResumeData } = job.data;
    if (!delayResumeData) {
      throw new Error('Delay resume job missing delayResumeData');
    }

    return this.systemWorkflowRunner.runWithStoredWorkflowModule(
      delayResumeData,
      () => this.resumeAdmittedDelay(job, delayResumeData),
    );
  }

  private async resumeAdmittedDelay(
    job: Job<WorkflowExecutionJobData>,
    delayResumeData: DelayResumeJobData,
  ): Promise<unknown> {
    const result = await this.executorService.resumeAfterDelay(delayResumeData);

    if (result._delayJobData) {
      await this.queueService.queueDelayedResume(
        result._delayJobData,
        this.calculateDelayMs(result._delayJobData),
        job.queueName,
      );
    }

    this.logger.log(`${this.logContext} delay resume completed`, {
      executionId: result.executionId,
      jobId: job.id,
      status: result.status,
      workflowId: result.workflowId,
    });

    return {
      executionId: result.executionId,
      status: result.status,
      workflowId: result.workflowId,
    };
  }

  /**
   * Process a scheduled fire produced by a workflow's BullMQ Job Scheduler.
   * BullMQ guarantees a single delayed job per scheduler id per tick, so this
   * is the only place a workflow cron schedule executes across the fleet.
   */
  private async processScheduledFire(
    job: Job<WorkflowExecutionJobData>,
  ): Promise<unknown> {
    const { workflowId } = job.data;
    if (!workflowId) {
      throw new Error('Scheduled fire job missing workflowId data');
    }

    await this.schedulerService.executeScheduledWorkflow(workflowId, job.id);

    this.logger.log(`${this.logContext} scheduled fire processed`, {
      jobId: job.id,
      workflowId,
    });

    return { workflowId };
  }

  private async processScheduledConversationFire(
    job: Job<WorkflowExecutionJobData>,
  ): Promise<unknown> {
    const { organizationId, scheduledConversationId } = job.data;
    if (!scheduledConversationId || !organizationId) {
      throw new Error(
        'Scheduled conversation fire job missing scheduledConversationId or organizationId data',
      );
    }

    await this.scheduledConversationRunner.executeScheduledFire(
      scheduledConversationId,
      organizationId,
      job.id,
    );

    return { scheduledConversationId };
  }

  /**
   * Calculate delay in ms from the delay job data.
   * Reads the resumeAt from the delay node's output in the cache.
   */
  private calculateDelayMs(data: DelayResumeJobData): number {
    const cache = data.nodeOutputCache;
    const delayNodeOutput = cache[data.delayNodeId] as
      | Record<string, unknown>
      | undefined;

    if (delayNodeOutput && typeof delayNodeOutput.delayMs === 'number') {
      return Math.max(0, delayNodeOutput.delayMs);
    }

    if (delayNodeOutput && typeof delayNodeOutput.resumeAt === 'string') {
      const resumeAt = new Date(delayNodeOutput.resumeAt);
      const now = new Date();
      return Math.max(0, resumeAt.getTime() - now.getTime());
    }

    // Default: no delay (execute immediately)
    return 0;
  }
}
