/**
 * A queued system run from its job to its work: the runner, the executor, the
 * graph runner and the stored brand limit are the real ones; the rows and the
 * action itself are stand-ins.
 */

import {
  LOST_RUN_BRANDS_MESSAGE,
  readStoredBrandLimit,
  resolveRunBrandLimit,
  withStoredBrandLimit,
} from '@api/collections/workflow-executions/services/run-brand-limit.util';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import { WORKFLOW_EXECUTOR } from '@api/collections/workflows/workflows.tokens';
import { createGenfeedActionNode } from '@genfeedai/actions';
import { MemberRole, WorkflowExecutionStatus } from '@genfeedai/contracts';
import {
  createExecutableActionNode,
  type ExecutableNode,
} from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import {
  getFullBrandLimit,
  runUnderBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';

vi.mock(
  '@api/collections/workflow-executions/services/workflow-cost-estimate',
  () => ({ captureWorkflowCostEstimate: async () => undefined }),
);

const NODE = createGenfeedActionNode({
  actionId: 'analytics.generic.discover',
  id: 'sync',
});
const VERSION = {
  graph: { edges: [], lockedNodeIds: [], nodes: [NODE] },
  id: 'version-1',
  inputSchema: [],
  version: 1,
};
const MIRROR = {
  config: {},
  currentVersion: VERSION,
  id: 'mirror-1',
  label: 'Sync analytics',
  metadata: {},
  organizationId: 'system',
  userId: 'system',
};

/** Runs a job queued with brand-1 and brand-2, for a member who has `brandIds` now. */
async function runQueuedJob(brandIds: string[], role = MemberRole.CREATOR) {
  let execution: Record<string, unknown> | null = null;
  const workedIn: (readonly string[] | undefined)[] = [];
  const prisma = asPrismaService({
    member: {
      findFirst: async () => ({
        brands: brandIds.map((id) => ({ id })),
        id: 'member-1',
        role: { key: role },
      }),
    },
    workflowExecution: { count: async () => 0, updateMany: async () => ({}) },
    workflowNodeClaim: {
      createMany: async () => ({ count: 1 }),
      findFirst: async () => null,
      updateMany: async () => ({ count: 1 }),
    },
    workflowVersion: { findFirst: async () => null },
  });
  const read = async () => execution;
  const executions = {
    captureMissingCostEstimate: read,
    completeExecution: async (_id: string, _org: string, error?: string) => {
      execution = { ...execution, error };
      return execution;
    },
    // As WorkflowExecutionsService.createExecution stores it.
    createExecution: async (
      _userId: string,
      organizationId: string,
      dto: Parameters<typeof resolveRunBrandLimit>[2] & { metadata?: object },
    ) => {
      execution = {
        id: 'execution-1',
        metadata: withStoredBrandLimit(
          dto.metadata ?? {},
          await resolveRunBrandLimit(prisma, organizationId, dto),
        ),
        result: {},
      };
      return execution;
    },
    findOne: read,
    findOneSelect: read,
    getRuntimeState: async () => null,
    prisma,
    setCreditsUsed: read,
    setFailedNodeId: read,
    startExecution: read,
    updateExecutionMetadata: read,
    updateExecutionProgress: read,
    updateNodeResult: read,
  };
  const workflow = {
    edges: [],
    id: MIRROR.id,
    lockedNodeIds: [],
    nodes: [
      createExecutableActionNode({
        actionId: 'analytics.generic.discover',
        id: 'sync',
        label: 'Sync',
      }),
    ],
    organizationId: 'org-1',
    userId: 'user-1',
    versionId: VERSION.id,
  };
  const executor = new WorkflowExecutorService(
    prisma,
    createMockLogger(),
    {
      applyRuntimeInputValues: () => workflow,
      convertToExecutableWorkflow: () => workflow,
      executeNode: async (node: ExecutableNode) => {
        workedIn.push(getFullBrandLimit()?.brandIds);
        return {
          completedAt: new Date(),
          creditsUsed: 0,
          nodeId: node.id,
          output: {},
          retryCount: 0,
          startedAt: new Date(),
          status: 'completed' as const,
        };
      },
    } as never,
    executions as never,
    {} as never,
    {
      emit: async () => undefined,
      publishBackgroundTaskUpdate: async () => undefined,
      publishWorkflowStatus: async () => undefined,
    } as never,
  );
  const runner = new SystemWorkflowRunnerService(prisma, {
    get: (token: unknown) => (token === WORKFLOW_EXECUTOR ? executor : {}),
  } as never);
  runner.registerWorkflow({
    canonicalId: 'analytics-sync',
    definition: { edges: [], nodes: [NODE] },
    description: 'Sync analytics.',
    label: MIRROR.label,
    resultNodeId: 'sync',
    retention: SystemWorkflowRetention.BACKGROUND,
  });
  vi.spyOn(
    runner as unknown as {
      ensureHiddenSystemWorkflowMirror: () => Promise<typeof MIRROR>;
    },
    'ensureHiddenSystemWorkflowMirror',
  ).mockResolvedValue(MIRROR);

  const jobData = withStoredBrandLimit(
    {},
    {
      brandIds: ['brand-1', 'brand-2'],
      heldByUserId: 'user-1',
      sharedCharactersIn: 'org-1',
    },
  );
  // As the worker runs the job.
  const run = runUnderBrandLimit(readStoredBrandLimit(jobData), () =>
    runner.startWorkflow({
      actionType: 'analytics-sync',
      canonicalId: 'analytics-sync',
      organizationId: 'org-1',
      source: 'test',
      userId: 'user-1',
    }),
  );
  return { run, workedIn };
}

describe('a system run whose starter lost brands while it waited', () => {
  beforeEach(() => vi.stubEnv('GENFEED_CLOUD', '1'));
  afterEach(() => vi.unstubAllEnvs());

  it('works only in the queued brands they still have', async () => {
    const { run, workedIn } = await runQueuedJob(['brand-2', 'brand-3']);

    await expect(run).resolves.toMatchObject({
      execution: { status: WorkflowExecutionStatus.COMPLETED },
    });
    expect(workedIn).toEqual([['brand-2']]);
  });

  it('does nothing and says why when none is left', async () => {
    const { run, workedIn } = await runQueuedJob(['brand-3']);

    await expect(run).rejects.toThrow(LOST_RUN_BRANDS_MESSAGE);
    expect(workedIn).toEqual([]);
  });

  it('keeps the queued brands for somebody who became an admin', async () => {
    const { run, workedIn } = await runQueuedJob([], MemberRole.ADMIN);

    await run;
    expect(workedIn).toEqual([['brand-1', 'brand-2']]);
  });
});
