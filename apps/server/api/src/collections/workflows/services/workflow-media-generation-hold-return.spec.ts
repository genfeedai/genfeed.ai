import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { WorkflowGenerationBillingService } from '@api/collections/credits/services/workflow-generation-billing.service';
import { runWithWorkflowGenerationDispatch } from '@api/collections/workflow-executions/services/workflow-generation-dispatch.context';
import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import type { WorkflowMediaDispatchAdmissionService } from '@api/collections/workflows/services/workflow-media-dispatch-admission.service';
import { WorkflowMediaGenerationExecutorRegistrarService } from '@api/collections/workflows/services/workflow-media-generation-executor-registrar.service';
import type { WorkflowMediaProviderPlanService } from '@api/collections/workflows/services/workflow-media-provider-plan.service';
import { recordFundedWorkflowSubmissionIntent } from '@api/collections/workflows/services/workflow-node-continuation-billing.util';
import { createWorkflowVideoDispatch } from '@api/collections/workflows/services/workflow-video-dispatch.testing';
import { workflowFundingFixture } from '@api/helpers/utils/credits/workflow-generation-funding.fixture';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import {
  CreditReservationStatus,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import type { WorkflowExecutionGenerationBilling } from '@genfeedai/contracts/interfaces/billing';
import type { Prisma } from '@genfeedai/prisma';
import {
  createExecutableActionNode,
  type INodeExecutor,
  type NodeExecutor,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const EXECUTION_ID = 'execution-a';
const ORGANIZATION_ID = 'org-a';
const BALANCE_BEFORE = 100;
const HELD = 6;

const wrapEngineExecutor =
  (executor: INodeExecutor) =>
  async (...args: Parameters<NodeExecutor>) =>
    (
      await executor.execute({
        context: args[2],
        inputs: args[1],
        node: args[0],
      })
    ).data;

/**
 * One funded run over an in-memory ledger. The real billing service and the
 * real executors decide what happens to the hold; only the stores, the media
 * lookup and the provider are stand-ins.
 */
function fundedRun(options: {
  mediaLookup?: () => void;
  provider?: () => string;
}) {
  const funding = workflowFundingFixture(EXECUTION_ID);
  const account = { balance: BALANCE_BEFORE - HELD };
  const execution = {
    generationBilling: funding,
    status: WorkflowExecutionStatus.RUNNING,
    userId: funding.manifest.actorUserId,
    workflowVersionId: funding.manifest.workflowVersionId,
  };
  const hold = {
    actorUserId: funding.manifest.actorUserId,
    amount: HELD,
    id: funding.reservationId,
    idempotencyKey: `workflow-generation:${EXECUTION_ID}`,
    metadata: { workflowFunding: funding },
    status: CreditReservationStatus.RESERVED,
  };
  const lock = { isDeadlocked: false };
  const prisma = {
    // What takes the row lock on the run, where parallel steps can collide.
    $queryRaw: async () => {
      if (lock.isDeadlocked)
        throw Object.assign(new Error('deadlock detected'), { code: '40P01' });
      return [];
    },
    $transaction: async (
      operation: (tx: Prisma.TransactionClient) => Promise<unknown>,
    ) => operation(prisma as unknown as Prisma.TransactionClient),
    creditReservation: {
      findFirst: async () => hold,
      updateMany: async (input: {
        data: { metadata: typeof hold.metadata };
      }) => {
        hold.metadata = input.data.metadata;
        return { count: 1 };
      },
    },
    workflowExecution: {
      findFirst: async (input: { where: { isDeleted: boolean } }) =>
        input.where.isDeleted ? null : execution,
      updateMany: async (input: {
        data: { generationBilling: WorkflowExecutionGenerationBilling };
      }) => {
        execution.generationBilling = input.data.generationBilling;
        return { count: 1 };
      },
    },
  };
  const tx = prisma as unknown as Prisma.TransactionClient;
  const billing = new WorkflowGenerationBillingService(
    asPrismaService(prisma),
    {
      releaseReservation: async () => {
        hold.status = CreditReservationStatus.RELEASED;
        account.balance += hold.amount;
      },
    } as unknown as CreditsUtilsService,
    createMockLogger(),
  );
  const helper = {
    buildImageIngredientUrl: (id: string) => `https://api.test/images/${id}`,
    buildVideoIngredientUrl: (id: string) => `https://api.test/videos/${id}`,
    // As the real helper: the submission intent commits before the provider runs.
    createAndLinkProcessingOutput: async (args: {
      runProvider: (ingredientId: string, continuationId: string) => unknown;
    }) => {
      await recordFundedWorkflowSubmissionIntent(
        billing,
        tx,
        EXECUTION_ID,
        ORGANIZATION_ID,
      );
      await args.runProvider('ingredient-1', 'continuation-1');
      return { ingredientId: 'ingredient-1', metadataId: 'metadata-1' };
    },
    wrapEngineExecutor,
  } as unknown as WorkflowEngineExecutorHelperService;
  const plan = {
    authorizeProviderInput: async (input: Record<string, unknown>) => {
      options.mediaLookup?.();
      return input;
    },
    canPrepareImage: true,
  } as unknown as WorkflowMediaProviderPlanService;

  return {
    account,
    async claimNode(nodeId: string, isDeadlocked = false) {
      lock.isDeadlocked = isDeadlocked;
      try {
        await billing.admitNode(
          tx,
          EXECUTION_ID,
          ORGANIZATION_ID,
          nodeId,
          `claim-${nodeId}`,
        );
      } finally {
        lock.isDeadlocked = false;
      }
    },
    close: () => billing.closeExecution(EXECUTION_ID, ORGANIZATION_ID),
    hold,
    async runNode(nodeId: string) {
      const allocation = funding.manifest.allocations.find(
        (item) => item.nodeId === nodeId,
      );
      if (!allocation) throw new Error(`No allocation for ${nodeId}`);
      const { actionId, dispatch, operationId } = allocation;
      const engine = new WorkflowEngine();
      new WorkflowMediaGenerationExecutorRegistrarService(
        generationKindsWithOff(),
        helper,
        createMockLogger(),
        plan,
        undefined,
        { runModel: async () => options.provider?.() } as never,
        undefined,
        undefined,
        {
          authorize: async () => ({
            dispatchFingerprint: dispatch.billableFingerprint,
            executionId: EXECUTION_ID,
            manifestHash: funding.manifestHash,
            operationId,
            prepared: {
              actionId,
              input: { image: 'https://api.test/images/source-1' },
              model: dispatch.modelKey,
              output: { brandId: 'brand-a' },
              provider: 'replicate',
            },
          }),
        } as unknown as WorkflowMediaDispatchAdmissionService,
        createWorkflowVideoDispatch({
          helper,
          runModel: async () => options.provider?.(),
        }),
      ).register(engine);

      const claimId = `claim-${nodeId}`;
      await billing.admitNode(
        tx,
        EXECUTION_ID,
        ORGANIZATION_ID,
        nodeId,
        claimId,
      );
      const inputs = new Map<string, unknown>();
      return runWithWorkflowGenerationDispatch(
        {
          claimId,
          executionId: EXECUTION_ID,
          inputs,
          operationId,
          organizationId: ORGANIZATION_ID,
        },
        async () =>
          engine.getExecutor('genfeedAction')?.(
            createExecutableActionNode({
              actionId,
              id: nodeId,
              parameters: {
                brandId: 'brand-a',
                model: dispatch.modelKey,
                prompt: 'A red chair',
              },
            }),
            inputs,
            {
              executionId: EXECUTION_ID,
              organizationId: ORGANIZATION_ID,
              runId: 'run-a',
              userId: 'user-a',
              workflowId: 'workflow-a',
              workflowVersionId: 'version-a',
            },
          ),
      );
    },
  };
}

describe('credit hold of a run that fails at a generation node', () => {
  it.each(['image', 'video'])(
    'returns every held credit when the %s node cannot find its media',
    async (nodeId) => {
      const run = fundedRun({
        mediaLookup: () => {
          throw new Error('Media is unavailable');
        },
      });

      await expect(run.runNode(nodeId)).rejects.toThrow('Media is unavailable');
      await run.close();

      expect(run.account.balance).toBe(BALANCE_BEFORE);
      expect(run.hold.status).toBe(CreditReservationStatus.RELEASED);
    },
  );

  it.each([
    ['no step was claimed', false],
    ['another step was claimed but never ran', true],
  ])(
    'returns every held credit when claiming a step fails and %s',
    async (_name, isSiblingClaimed) => {
      const run = fundedRun({});
      if (isSiblingClaimed) await run.claimNode('image');

      await expect(run.claimNode('video', true)).rejects.toThrow(
        'deadlock detected',
      );
      await run.close();

      expect(run.account.balance).toBe(BALANCE_BEFORE);
      expect(run.hold.status).toBe(CreditReservationStatus.RELEASED);
    },
  );

  it('keeps the hold when the provider call fails without a proven outcome', async () => {
    const run = fundedRun({
      provider: () => {
        throw new Error('socket hang up');
      },
    });

    await expect(run.runNode('image')).rejects.toThrow('socket hang up');
    await run.close();

    expect(run.account.balance).toBe(BALANCE_BEFORE - HELD);
    expect(run.hold.status).toBe(CreditReservationStatus.RESERVED);
  });
});
