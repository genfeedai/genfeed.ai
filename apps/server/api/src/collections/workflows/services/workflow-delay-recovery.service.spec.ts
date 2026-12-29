import type { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { WorkflowDelayRecoveryService } from '@api/collections/workflows/services/workflow-delay-recovery.service';
import type { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import type { DelayResumeJobData } from '@api/collections/workflows/services/workflow-executor.types';
import { getOrganizationModuleExecutionContext } from '@api/common/organization-modules/organization-module-execution.context';
import { WORKFLOW_BACKGROUND_QUEUE } from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it } from 'vitest';

/** One sweep over paused runs. The query itself is covered on PostgreSQL. */
async function sweep(runIds: string[], unreadable?: string) {
  const queued: Array<{
    data: DelayResumeJobData;
    delayMs: number;
    module?: string;
    queueName?: string;
  }> = [];
  const service = new WorkflowDelayRecoveryService(
    asPrismaService({
      workflowExecution: {
        findMany: async ({
          take,
          where,
        }: {
          take: number;
          where: { id?: { gt: string }; nodeResults: { none?: object } };
        }) =>
          // No run here waited past the recovery window.
          (where.nodeResults.none ? [] : runIds)
            .filter((id) => !where.id || id > where.id.gt)
            .slice(0, take)
            .map((id) => ({
              id,
              nodeResults: [{ nodeId: 'wait' }],
              organizationId: 'org-1',
            })),
      },
      workflowNodeClaim: { findFirst: async () => null },
    }),
    {
      findOne: async ({ id }: { id: string }) => {
        if (id === unreadable) throw new Error('connection lost');
        return {
          id,
          inputValues: { topic: 'launch' },
          metadata: { platform: 'twitter', triggerType: 'mentionTrigger' },
          nodeResults: [
            {
              nodeId: 'wait',
              output: {
                data: 'brief',
                delayMs: 5,
                paused: true,
                resume: {
                  moduleId: 'automation',
                  queueName: WORKFLOW_BACKGROUND_QUEUE,
                },
                resumeAt: '2026-01-01T00:00:00.000Z',
              },
            },
          ],
          organizationId: 'org-1',
          userId: 'user-1',
          workflowId: 'workflow-1',
        };
      },
    } as unknown as WorkflowExecutionsService,
    {
      queueDelayedResume: async (
        data: DelayResumeJobData,
        delayMs: number,
        queueName?: string,
      ) => {
        queued.push({
          data,
          delayMs,
          module: getOrganizationModuleExecutionContext()?.moduleId,
          queueName,
        });
        return 'job';
      },
    } as unknown as WorkflowExecutionQueueService,
    createMockLogger(),
    {} as never,
    {} as never,
  );
  await service.recoverOverdueDelays();
  return queued;
}

describe('the sweep over delays that ended without a job (#14345)', () => {
  it('queues the resume from the rows of the run, as it was started', async () => {
    expect(await sweep(['run-1'])).toEqual([
      {
        data: {
          delayNodeId: 'wait',
          executionId: 'run-1',
          nodeOutputCache: {
            wait: {
              data: 'brief',
              delayMs: 5,
              resumeAt: '2026-01-01T00:00:00.000Z',
            },
          },
          organizationId: 'org-1',
          remainingNodeIds: [],
          triggerEvent: {
            data: { topic: 'launch' },
            organizationId: 'org-1',
            platform: 'twitter',
            type: 'mentionTrigger',
            userId: 'user-1',
          },
          userId: 'user-1',
          workflowId: 'workflow-1',
        },
        delayMs: 0,
        module: 'automation',
        queueName: WORKFLOW_BACKGROUND_QUEUE,
      },
    ]);
  });

  it('goes on past a run it cannot read, and past the first page', async () => {
    const ids = Array.from(
      { length: 101 },
      (_, index) => `run-${1000 + index}`,
    );

    const queued = await sweep(ids, 'run-1000');

    expect(queued.map(({ data }) => data.executionId)).toEqual(ids.slice(1));
  });
});
