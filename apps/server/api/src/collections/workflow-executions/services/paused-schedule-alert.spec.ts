import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import type { RecordActivityInput } from '@api/services/activity-recording/activity-recording.types';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

/** Fails member-1's run of author-1's workflow, and returns what is recorded. */
async function failRun(isSchedulePause?: boolean, logger = createMockLogger()) {
  const recorded: RecordActivityInput[] = [];
  const run = {
    id: 'run-1',
    organizationId: 'org-1',
    startedAt: null,
    status: WorkflowExecutionStatus.PENDING,
    trigger: 'scheduled',
    userId: 'member-1',
    workflow: { label: 'Morning post', metadata: {}, userId: 'author-1' },
    workflowId: 'workflow-1',
  };
  const tables = {
    workflowExecution: {
      findFirst: async () => run,
      updateMany: async () => ({ count: 1 }),
    },
  };
  const service = new WorkflowExecutionsService(
    asPrismaService({
      ...tables,
      $transaction: async (work: (tx: typeof tables) => unknown) =>
        await work(tables),
    }),
    logger as never,
    { emitExecutionOutcome: async () => undefined } as never,
    {
      recordInTransaction: async (_tx: unknown, input: RecordActivityInput) => {
        recorded.push(input);
        return { commit: null };
      },
    } as never,
    {} as never,
    {} as never,
  );
  await service.completeExecution('run-1', 'org-1', 'It was paused', {
    isSchedulePause,
  });
  return recorded;
}

describe('the alert of a failed run', () => {
  it('goes to the person and the owner, with the reason, for a paused schedule', async () => {
    expect(await failRun(true)).toMatchObject([
      {
        alert: { isOwnerAlerted: true },
        userId: 'member-1',
        value: 'It was paused',
      },
    ]);
  });

  it('goes to the author alone for any other failure', async () => {
    const [activity] = await failRun();

    expect(activity).toMatchObject({
      userId: 'author-1',
      value: 'Morning post',
    });
    expect(activity.alert?.isOwnerAlerted).toBeFalsy();
  });

  it('leaves the cause in the server log', async () => {
    const logger = createMockLogger();
    await failRun(false, logger);

    expect(logger.warn).toHaveBeenCalledWith(
      'Workflow execution failed',
      expect.objectContaining({
        error: 'It was paused',
        executionId: 'run-1',
        workflowId: 'workflow-1',
      }),
    );
  });
});
