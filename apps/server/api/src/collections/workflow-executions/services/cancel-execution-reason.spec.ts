import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import {
  AgentFailureReason,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

/** Stops a waiting run, and returns it as it is read afterwards. */
async function cancelRun(reason?: AgentFailureReason) {
  let run: Record<string, unknown> = {
    failureReason: null,
    id: 'run-1',
    organizationId: 'org-1',
    startedAt: null,
    status: WorkflowExecutionStatus.PENDING,
    trigger: 'scheduled',
    userId: 'member-1',
    workflowId: 'workflow-1',
  };
  const tables = {
    workflowExecution: {
      findFirst: async () => run,
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        run = { ...run, ...data };
        return { count: 1 };
      },
    },
  };
  const service = new WorkflowExecutionsService(
    asPrismaService({
      ...tables,
      $transaction: async (work: (tx: typeof tables) => unknown) =>
        await work(tables),
    }),
    createMockLogger() as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return await service.cancelExecution('run-1', 'org-1', reason);
}

describe('the reason of a cancelled run', () => {
  it('is kept on the run', async () => {
    await expect(cancelRun(AgentFailureReason.TIMEOUT)).resolves.toMatchObject({
      failureReason: AgentFailureReason.TIMEOUT,
      status: WorkflowExecutionStatus.CANCELLED,
    });
  });

  it('stays empty when the caller does not know it', async () => {
    await expect(cancelRun()).resolves.toMatchObject({
      failureReason: null,
      status: WorkflowExecutionStatus.CANCELLED,
    });
  });
});
