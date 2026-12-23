import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import {
  type SystemWorkflowGraphDefinition,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { createGenfeedActionNode } from '@genfeedai/actions';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';

export const enqueueDefinition: SystemWorkflowGraphDefinition = {
  canonicalId: 'clipper-hook-review',
  definition: {
    edges: [],
    nodes: [
      createGenfeedActionNode({
        actionId: 'youtube.resolve-source',
        id: 'review-hook',
      }),
    ],
  },
  description: 'Review one generated hook clip.',
  label: 'Clip Hook Review',
  resultNodeId: 'review-hook',
  retention: SystemWorkflowRetention.BACKGROUND,
};

interface PendingQueueing {
  accept: () => void;
  fail: () => void;
}

/**
 * The workflow runner over the real execution service. The test decides when
 * and how each attempt to queue a job ends.
 */
export function createEnqueueHarness(
  prisma: PrismaService,
  ids: { organizationId: string; userId: string; workflowId: string },
) {
  const pending: PendingQueueing[] = [];
  /** Runs whose credit hold was closed. */
  const releasedHolds: string[] = [];
  const executions = new WorkflowExecutionsService(
    prisma,
    createMockLogger(),
    { emitExecutionOutcome: async () => undefined } as never,
    {
      afterCommit: async () => undefined,
      recordInTransaction: async () => ({ commit: null }),
    } as never,
    {} as never,
    {
      closeTerminal: async (executionId: string) => {
        releasedHolds.push(executionId);
      },
    } as never,
  );
  const queue = {
    queueSystemWorkflow: () =>
      new Promise<string>((resolve, reject) => {
        pending.push({
          accept: () => resolve('job'),
          fail: () => reject(new Error('queue unavailable')),
        });
      }),
  };
  const runner = new SystemWorkflowRunnerService(prisma, {
    get: (token: unknown) =>
      token === WorkflowExecutionQueueService ? queue : executions,
  } as never);
  Object.assign(runner, {
    ensureHiddenSystemWorkflowMirror: async () => ({
      currentVersion: { id: ids.workflowId },
      id: ids.workflowId,
      label: enqueueDefinition.label,
    }),
  });

  return {
    /** The spec registers `enqueueDefinition` on it before submitting. */
    runner,
    releasedHolds,
    /** One submit; resolves with the run it queued, or why it failed. */
    submit: (idempotencyKey?: string) =>
      runner
        .enqueueWorkflow(
          {
            actionType: enqueueDefinition.canonicalId,
            canonicalId: enqueueDefinition.canonicalId,
            idempotencyKey,
            organizationId: ids.organizationId,
            source: 'test',
            userId: ids.userId,
          },
          { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
        )
        .then(
          ({ executionId }) => ({ error: undefined, executionId }),
          (error: Error) => ({
            error: error.message,
            executionId: undefined,
          }),
        ),
    /** The attempts waiting on the queue, once there are `count` of them. */
    queueing: async (count: number): Promise<PendingQueueing[]> => {
      const deadline = Date.now() + 10_000;
      while (pending.length < count) {
        if (Date.now() > deadline) {
          throw new Error(
            `${pending.length} of ${count} submits reached the queue`,
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      return pending.splice(0, count);
    },
  };
}
