import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import {
  addDelayRefusal,
  DELAY_RECOVERY_WINDOW_MS,
  readDelayPause,
} from '@api/collections/workflows/utils/workflow-delay-pause.util';
import { readStoredTriggerEvent } from '@api/collections/workflows/utils/workflow-persisted-run-options.util';
import { readModuleAccessDenial } from '@api/common/organization-modules/module-access-denial.util';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { runWithOrganizationModule } from '@api/common/organization-modules/organization-module-execution.context';
import { runWithActionOrigin } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import {
  ORGANIZATION_MODULES,
  type OrganizationModuleId,
} from '@genfeedai/contracts/constants';
import type { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const RECOVERY_PAGE_SIZE = 100;
/** A resume job that is merely due gets this long to start on its own. */
const RECOVERY_GRACE_MS = 60 * 1000;

type OverdueRun = { id: string; organizationId: string };

/** Steps that wait at a delay whose end meets every given bound. */
const pausedDelay = (
  ...resumeAt: Array<{ gte: string } | { lt: string } | { lte: string }>
) =>
  ({
    AND: [
      { output: { equals: true, path: ['paused'] } },
      ...resumeAt.map((bound) => ({
        output: { ...bound, path: ['resumeAt'] },
      })),
    ],
    nodeType: 'delay',
    status: WorkflowExecutionStatus.COMPLETED,
  }) satisfies Prisma.WorkflowExecutionNodeResultWhereInput;

/**
 * Resumes runs whose delay ended without a job to resume them (#14345): the
 * process stopped between recording the pause and queueing the job, or the
 * queue could not be reached. A run whose module was refused at that moment is
 * resumed once the module is back (#14819). Any other job that exists, in any
 * state, is left alone, so a run is never resumed twice.
 *
 * A run whose module is refused for `DELAY_RECOVERY_WINDOW_MS` is ended.
 */
@Traced()
@Injectable()
export class WorkflowDelayRecoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly executions: WorkflowExecutionsService,
    private readonly queue: WorkflowExecutionQueueService,
    private readonly logger: LoggerService,
    private readonly executor: WorkflowExecutorService,
    private readonly moduleAccess: OrganizationModuleAccessService,
  ) {}

  async recoverOverdueDelays(now: Date = new Date()): Promise<void> {
    const windowStart = new Date(
      now.getTime() - DELAY_RECOVERY_WINDOW_MS,
    ).toISOString();
    const dueBefore = new Date(now.getTime() - RECOVERY_GRACE_MS).toISOString();

    await this.sweep(
      pausedDelay({ gte: windowStart }, { lte: dueBefore }),
      undefined,
      (run, nodeId) => this.resumeRun(run, nodeId, now),
    );
    // A run that also waits at a later delay still goes on from there.
    await this.sweep(
      pausedDelay({ lt: windowStart }),
      pausedDelay({ gte: windowStart }),
      (run, nodeId) => this.endRefusedRun(run, nodeId, now),
    );
  }

  /** Calls `settle` for every running run paused at an `overdue` step. */
  private async sweep(
    overdue: Prisma.WorkflowExecutionNodeResultWhereInput,
    except: Prisma.WorkflowExecutionNodeResultWhereInput | undefined,
    settle: (run: OverdueRun, nodeId: string) => Promise<void>,
  ): Promise<void> {
    let cursor: string | undefined;
    for (;;) {
      // tenant-scope-ignore: platform sweep over every tenant's paused runs; each run is settled with its own organizationId
      const runs = await this.prisma.workflowExecution.findMany({
        orderBy: { id: 'asc' },
        select: {
          id: true,
          nodeResults: { select: { nodeId: true }, where: overdue },
          organizationId: true,
        },
        take: RECOVERY_PAGE_SIZE,
        where: {
          ...(cursor ? { id: { gt: cursor } } : {}),
          isDeleted: false,
          nodeResults: { some: overdue, ...(except ? { none: except } : {}) },
          status: WorkflowExecutionStatus.RUNNING,
        },
      });
      for (const run of runs) {
        for (const { nodeId } of run.nodeResults) {
          await this.recoverRun(run, () => settle(run, nodeId), nodeId);
        }
      }
      if (runs.length < RECOVERY_PAGE_SIZE) return;
      cursor = runs[runs.length - 1]?.id;
    }
  }

  private async recoverRun(
    run: OverdueRun,
    settle: () => Promise<void>,
    nodeId: string,
  ): Promise<void> {
    try {
      await settle();
    } catch (error: unknown) {
      this.logger.error('Failed to recover a delayed workflow run', error, {
        executionId: run.id,
        nodeId,
        organizationId: run.organizationId,
      });
    }
  }

  private async resumeRun(
    run: OverdueRun,
    nodeId: string,
    now: Date,
  ): Promise<void> {
    try {
      await this.queueResume(run, nodeId);
    } catch (error: unknown) {
      const denial = readModuleAccessDenial(error);
      if (!denial) throw error;
      const { pause, stored } = await this.readPausedStep(run, nodeId);
      if (!pause || pause.refusal?.moduleId === denial.moduleId) return;
      await this.recordRefusal(run, nodeId, stored, denial.moduleId, now);
    }
  }

  /**
   * Ends a run whose module has been refused for the whole window. The time
   * counts from the first refusal seen here, so a run that was stuck before is
   * not ended at once. Any other overdue run is left to the stale-run sweep.
   */
  private async endRefusedRun(
    run: OverdueRun,
    nodeId: string,
    now: Date,
  ): Promise<void> {
    const { id: executionId, organizationId } = run;
    const { execution, pause, stored } = await this.readPausedStep(run, nodeId);
    const moduleId = pause?.refusal?.moduleId ?? pause?.moduleId;
    if (!execution || !pause || !moduleId) return;
    const reason = await this.readRefusalReason(organizationId, moduleId);
    if (!reason) return;
    if (!pause.refusal) {
      await this.recordRefusal(run, nodeId, stored, moduleId, now);
      return;
    }
    const refusedForMs = now.getTime() - pause.refusal.since.getTime();
    if (refusedForMs < DELAY_RECOVERY_WINDOW_MS) return;
    // Late, but it will still resume the run.
    if (await this.queue.hasLiveDelayedResume(executionId, nodeId)) return;
    await this.executor.failUnresumableExecution({
      errorMessage: `This run waited at a delay and could not continue within 24 hours of the delay ending, because ${reason}.`,
      executionId,
      organizationId,
      startedAt: execution.startedAt ?? now,
      userId: execution.userId,
      workflowId: String(execution.workflowId),
    });
  }

  private async readPausedStep(run: OverdueRun, nodeId: string) {
    const execution = await this.executions.findOne({
      id: run.id,
      organizationId: run.organizationId,
    });
    const stored = execution?.nodeResults.find(
      (step) => step.nodeId === nodeId,
    )?.output;
    return { execution, pause: readDelayPause(stored), stored };
  }

  /** Only while the step is paused: a run that just went on stays resumed. */
  private async recordRefusal(
    run: OverdueRun,
    nodeId: string,
    stored: unknown,
    moduleId: string,
    since: Date,
  ): Promise<void> {
    await this.prisma.workflowExecutionNodeResult.updateMany({
      data: {
        output: addDelayRefusal(stored as Record<string, unknown>, {
          moduleId,
          since,
        }) as Prisma.InputJsonObject,
      },
      where: {
        executionId: run.id,
        nodeId,
        organizationId: run.organizationId,
        output: { equals: true, path: ['paused'] },
      },
    });
  }

  /** Why the module is refused now, or null while it may be used. */
  private async readRefusalReason(
    organizationId: string,
    moduleId: OrganizationModuleId,
  ): Promise<string | null> {
    try {
      await this.moduleAccess.assertAccess(organizationId, moduleId);
      return null;
    } catch (error: unknown) {
      const denial = readModuleAccessDenial(error);
      if (!denial) throw error;
      const { label } = ORGANIZATION_MODULES[moduleId];
      return denial.code === 'ORGANIZATION_MODULE_SWITCHED_OFF'
        ? `${label} is switched off`
        : `${label} needs an active subscription`;
    }
  }

  private async queueResume(run: OverdueRun, nodeId: string): Promise<void> {
    const { id: executionId, organizationId } = run;
    const [execution, claim] = await Promise.all([
      this.executions.findOne({ id: executionId, organizationId }),
      // A pause recorded before its output was stored in full has only the
      // claim to say what the delay hands on.
      this.prisma.workflowNodeClaim.findFirst({
        select: { output: true },
        where: { executionId, nodeId, organizationId },
      }),
    ]);
    const pause = readDelayPause(
      execution?.nodeResults.find((step) => step.nodeId === nodeId)?.output,
    );
    if (!execution || !pause) return;

    const queueResume = () =>
      this.queue.queueDelayedResume(
        {
          delayNodeId: nodeId,
          executionId,
          nodeOutputCache: { [nodeId]: claim?.output ?? pause.output },
          organizationId,
          // The resumed run reads what is left from its own rows.
          remainingNodeIds: [],
          triggerEvent: readStoredTriggerEvent(execution),
          userId: execution.userId,
          workflowId: String(execution.workflowId),
        },
        0,
        pause.queueName,
      );
    const { moduleId } = pause;
    // The run goes on with the origin and module it started with.
    await runWithActionOrigin(execution.metadata ?? {}, () =>
      moduleId
        ? runWithOrganizationModule({ moduleId, organizationId }, queueResume)
        : queueResume(),
    );
  }
}
