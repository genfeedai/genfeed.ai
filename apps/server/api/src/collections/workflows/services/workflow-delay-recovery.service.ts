import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import {
  DELAY_RECOVERY_WINDOW_MS,
  readDelayPause,
} from '@api/collections/workflows/utils/workflow-delay-pause.util';
import { readStoredTriggerEvent } from '@api/collections/workflows/utils/workflow-persisted-run-options.util';
import { runWithOrganizationModule } from '@api/common/organization-modules/organization-module-execution.context';
import { runWithActionOrigin } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const RECOVERY_PAGE_SIZE = 100;
/** A resume job that is merely due gets this long to start on its own. */
const RECOVERY_GRACE_MS = 60 * 1000;

type OverdueRun = { id: string; organizationId: string };

/**
 * Resumes runs whose delay ended without a job to resume them (#14345): the
 * process stopped between recording the pause and queueing the job, or the
 * queue could not be reached. A job that exists, in any state, is left alone,
 * so a run is never resumed twice.
 */
@Traced()
@Injectable()
export class WorkflowDelayRecoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly executions: WorkflowExecutionsService,
    private readonly queue: WorkflowExecutionQueueService,
    private readonly logger: LoggerService,
  ) {}

  async recoverOverdueDelays(now: Date = new Date()): Promise<void> {
    const overdueStep = {
      AND: [
        { output: { equals: true, path: ['paused'] } },
        {
          output: {
            gte: new Date(
              now.getTime() - DELAY_RECOVERY_WINDOW_MS,
            ).toISOString(),
            path: ['resumeAt'],
          },
        },
        {
          output: {
            lte: new Date(now.getTime() - RECOVERY_GRACE_MS).toISOString(),
            path: ['resumeAt'],
          },
        },
      ],
      nodeType: 'delay',
      status: WorkflowExecutionStatus.COMPLETED,
    } satisfies Prisma.WorkflowExecutionNodeResultWhereInput;

    let cursor: string | undefined;
    for (;;) {
      // tenant-scope-ignore: platform sweep over every tenant's paused runs; each run is resumed with its own organizationId
      const runs = await this.prisma.workflowExecution.findMany({
        orderBy: { id: 'asc' },
        select: {
          id: true,
          nodeResults: { select: { nodeId: true }, where: overdueStep },
          organizationId: true,
        },
        take: RECOVERY_PAGE_SIZE,
        where: {
          ...(cursor ? { id: { gt: cursor } } : {}),
          isDeleted: false,
          nodeResults: { some: overdueStep },
          status: WorkflowExecutionStatus.RUNNING,
        },
      });
      for (const run of runs) {
        for (const { nodeId } of run.nodeResults) {
          await this.recoverRun(run, nodeId);
        }
      }
      if (runs.length < RECOVERY_PAGE_SIZE) return;
      cursor = runs[runs.length - 1]?.id;
    }
  }

  private async recoverRun(run: OverdueRun, nodeId: string): Promise<void> {
    try {
      await this.queueResume(run, nodeId);
    } catch (error: unknown) {
      this.logger.error('Failed to recover a delayed workflow run', error, {
        executionId: run.id,
        nodeId,
        organizationId: run.organizationId,
      });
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
