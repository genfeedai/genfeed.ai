import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { WorkflowGenerationBillingService } from '@api/collections/credits/services/workflow-generation-billing.service';
import { WorkflowReviewGateService } from '@api/collections/workflows/services/workflow-review-gate.service';
import { WorkflowFundingAdmissionClosedException } from '@api/exceptions/business-logic.exception';
import { applyWorkflowOperationEvidence } from '@api/helpers/utils/credits/workflow-generation-evidence.util';
import { workflowFundingFixture } from '@api/helpers/utils/credits/workflow-generation-funding.fixture';
import {
  CreditReservationStatus,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import type { WorkflowExecutionGenerationBilling } from '@genfeedai/contracts/interfaces/billing';
import type { Prisma } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const HOUR_MS = 60 * 60 * 1000;
const STARTED_AT = new Date('2026-12-23T22:00:00.000Z');
const EXECUTION_ID = 'execution-a';
const ORGANIZATION_ID = 'org-a';

/**
 * The review gate over the real billing service. The fixture run funds an image
 * and a video step with one 6-credit hold, valid for 2 hours from the start.
 */
function createRun(options: { autoApprove?: boolean } = {}) {
  const funding: WorkflowExecutionGenerationBilling = {
    ...workflowFundingFixture(EXECUTION_ID),
    expiresAt: new Date(STARTED_AT.getTime() + 2 * HOUR_MS).toISOString(),
  };
  const execution = {
    generationBilling: funding,
    status: WorkflowExecutionStatus.RUNNING as WorkflowExecutionStatus,
    userId: 'user-a',
    workflowVersionId: 'version-a',
  };
  const hold = {
    actorUserId: 'user-a',
    amount: 6,
    expiresAt: new Date(funding.expiresAt),
    id: `hold-${EXECUTION_ID}`,
    idempotencyKey: `workflow-generation:${EXECUTION_ID}`,
    metadata: { workflowFunding: funding },
    organizationId: ORGANIZATION_ID,
    status: CreditReservationStatus.RESERVED as CreditReservationStatus,
    workloadId: EXECUTION_ID,
    workloadType: 'workflow-generation',
  };
  const prisma = {
    $queryRaw: async () => [],
    $transaction: async (
      operation: (tx: Prisma.TransactionClient) => Promise<unknown>,
    ) => operation(prisma as unknown as Prisma.TransactionClient),
    creditReservation: {
      findFirst: async () => hold,
      updateMany: async (input: { data: Partial<typeof hold> }) => {
        Object.assign(hold, input.data);
        return { count: 1 };
      },
    },
    workflowExecution: {
      findFirst: async () => execution,
      updateMany: async (input: { data: Partial<typeof execution> }) => {
        Object.assign(execution, input.data);
        return { count: 1 };
      },
    },
  };
  const ledger = { charged: 0, released: 0, reserved: 0 };
  const billing = new WorkflowGenerationBillingService(
    asPrismaService(prisma),
    {
      findReservationForWorkload: async () => hold,
      releaseReservation: async () => {
        ledger.released += hold.amount;
        hold.status = CreditReservationStatus.RELEASED;
      },
      reserveCredits: async () => {
        ledger.reserved += 6;
        return hold;
      },
      settleReservation: async (input: { actualAmount: number }) => {
        ledger.charged += input.actualAmount;
        hold.status = CreditReservationStatus.SETTLED;
      },
    } as unknown as CreditsUtilsService,
    createMockLogger(),
  );

  const nodeResults = new Map<string, WorkflowExecutionStatus>();
  let isLeased = false;
  let gate: string | null = null;
  let remaining: string[] = [];
  const started: string[] = [];
  /** Claims a paid step as the graph does, and finishes it at the provider. */
  const runPaidStep = async (nodeId: string) => {
    const tx = prisma as unknown as Prisma.TransactionClient;
    await billing.admitClaimedNode(
      tx,
      EXECUTION_ID,
      ORGANIZATION_ID,
      nodeId,
      `claim-${nodeId}`,
    );
    started.push(nodeId);
    const plan = execution.generationBilling;
    const allocation = plan.manifest.allocations.find(
      (item) => item.nodeId === nodeId,
    );
    if (!allocation) return;
    const { operationId } = allocation;
    await billing.recordSubmissionIntent(
      tx,
      EXECUTION_ID,
      ORGANIZATION_ID,
      operationId,
      allocation.dispatch.billableFingerprint,
      `claim-${nodeId}`,
    );
    const observedAt = new Date().toISOString();
    const completed = applyWorkflowOperationEvidence(
      execution.generationBilling,
      {
        artifacts: [
          { assetKey: `out/${nodeId}`, ingredientId: nodeId, role: 'primary' },
        ],
        completion: {
          ...allocation.dispatch.quantities,
          completedOutputs: 1,
          successfulRequests: 1,
        },
        intentId: operationId,
        observedAt,
        operationId,
        phase: 'completed',
        proofId: nodeId,
      },
    );
    execution.generationBilling = completed;
    hold.metadata = { workflowFunding: completed };
  };

  const service = new WorkflowReviewGateService(
    {
      applyRuntimeInputValues: (_doc: unknown, workflow: unknown) => workflow,
      convertToExecutableWorkflow: (workflow: object) => ({
        ...workflow,
        edges: [],
        nodes: [],
      }),
    } as never,
    {
      claimPendingReviewGate: async () => {
        if (isLeased) return false;
        isLeased = true;
        return true;
      },
      completePendingReviewGateClaim: async () => {
        isLeased = false;
        gate = null;
        return true;
      },
      findOne: async () => ({
        ...execution,
        completedAt: null,
        id: EXECUTION_ID,
        metadata: {
          pendingApproval: gate && {
            autoApproveIfNoResponse: options.autoApprove ?? false,
            nodeId: gate,
            notifyChannels: [],
            requestedAt: new Date().toISOString(),
            timeoutHours: 24,
          },
        },
        nodeResults: [],
        organizationId: ORGANIZATION_ID,
        startedAt: STARTED_AT,
        workflowId: 'workflow-1',
      }),
      releasePendingReviewGateClaim: async () => {
        isLeased = false;
        return true;
      },
      updateExecutionMetadata: async () => null,
      updateNodeResult: async (
        _id: string,
        result: { nodeId: string; status: WorkflowExecutionStatus },
      ) => {
        nodeResults.set(result.nodeId, result.status);
        return null;
      },
    } as never,
    {
      findPinnedWorkflow: async () => ({
        id: 'workflow-1',
        organizationId: ORGANIZATION_ID,
      }),
      getWorkflowLabel: () => 'Creator swap',
    } as never,
    { collectDownstreamNodeIds: () => remaining } as never,
    {
      clearEtaPlan: () => undefined,
      extractEtaFromMetadata: () => undefined,
      publishWorkflowStatus: async () => undefined,
      publishWorkflowTaskUpdate: async () => undefined,
    } as never,
    {
      // A finished run closes its funding, whatever ended it.
      finalizeExecution: async (input: {
        finalStatus: WorkflowExecutionStatus;
      }) => {
        execution.status = input.finalStatus;
        await billing.closeTerminal(EXECUTION_ID, ORGANIZATION_ID);
        return { id: EXECUTION_ID, metadata: {} };
      },
      mapRunResultToExecutionStatus: () => WorkflowExecutionStatus.RUNNING,
    } as never,
    { findResumeRefusal: async () => undefined } as never,
    undefined,
    async () => {
      for (const nodeId of remaining) await runPaidStep(nodeId);
      return { status: 'running' } as never;
    },
    undefined,
    (executionId, organizationId) =>
      billing.renewAdmission(executionId, organizationId),
  );
  return {
    billing,
    decide: (isApproved: boolean) =>
      service.submitReviewGateApproval(
        'workflow-1',
        EXECUTION_ID,
        'reviewer-1',
        ORGANIZATION_ID,
        gate ?? '',
        isApproved,
      ),
    execution,
    hold,
    ledger,
    nodeResults,
    pauseAt: (nodeId: string, nextNodeIds: string[]) => {
      gate = nodeId;
      remaining = nextNodeIds;
    },
    pendingGate: () => gate,
    started,
    timeOut: () =>
      service.resolveTimedOutReviewGate(
        'workflow-1',
        EXECUTION_ID,
        ORGANIZATION_ID,
        gate ?? '',
      ),
  };
}

const waitHours = (hours: number) =>
  vi.setSystemTime(new Date(Date.now() + hours * HOUR_MS));

describe('funding of a run that waits for a review (#14410)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(STARTED_AT);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('continues past both gates when each is approved late in its 24 hours', async () => {
    const run = createRun();

    run.pauseAt('review-still', ['image']);
    waitHours(14);
    await run.decide(true);
    run.pauseAt('review-clip', ['video']);
    waitHours(23);
    await run.decide(true);

    expect(run.started).toEqual(['image', 'video']);
    // One hold paid for the whole run: nothing reserved again or charged yet.
    expect(run.ledger).toEqual({ charged: 0, released: 0, reserved: 0 });
    expect(run.hold).toMatchObject({
      amount: 6,
      expiresAt: new Date(Date.now() + 2 * HOUR_MS),
      status: CreditReservationStatus.RESERVED,
    });

    run.execution.status = WorkflowExecutionStatus.COMPLETED;
    await run.billing.closeTerminal(EXECUTION_ID, ORGANIZATION_ID);
    await run.billing.closeTerminal(EXECUTION_ID, ORGANIZATION_ID);

    expect(run.ledger).toEqual({ charged: 6, released: 0, reserved: 0 });
  });

  it('charges only the finished step when the second review is rejected late', async () => {
    const run = createRun();
    run.pauseAt('review-still', ['image']);
    waitHours(14);
    await run.decide(true);
    run.pauseAt('review-clip', ['video']);
    waitHours(20);

    await run.decide(false);

    expect(run.ledger.charged).toBe(1);
    expect(run.hold.status).toBe(CreditReservationStatus.SETTLED);
  });

  it('leaves no hold behind when nobody answers', async () => {
    const run = createRun();
    run.pauseAt('review-still', ['image', 'video']);
    waitHours(24);

    await run.timeOut();

    expect(run.execution.status).toBe(WorkflowExecutionStatus.FAILED);
    expect(run.ledger).toEqual({ charged: 0, released: 6, reserved: 0 });
  });

  it('keeps the review open and explains why when the funding is gone', async () => {
    const run = createRun();
    run.pauseAt('review-still', ['image']);
    waitHours(3);
    await run.billing.closeExecution(EXECUTION_ID, ORGANIZATION_ID);

    await expect(run.decide(true)).rejects.toMatchObject({
      response: {
        code: 'WORKFLOW_FUNDING_ADMISSION_CLOSED',
        detail: expect.stringContaining('Reject this review'),
      },
    });

    expect(run.pendingGate()).toBe('review-still');
    expect(run.nodeResults.size).toBe(0);
    expect(run.started).toEqual([]);
    expect(run.hold.status).toBe(CreditReservationStatus.RELEASED);
    await expect(run.decide(false)).resolves.toMatchObject({
      status: 'rejected',
    });
  });

  it('ends an auto-approved run whose funding is gone instead of retrying forever', async () => {
    const run = createRun({ autoApprove: true });
    run.pauseAt('review-still', ['image']);
    waitHours(24);
    await run.billing.closeExecution(EXECUTION_ID, ORGANIZATION_ID);

    await expect(run.timeOut()).resolves.toMatchObject({
      resolution: 'rejected',
    });

    expect(run.execution.status).toBe(WorkflowExecutionStatus.FAILED);
    expect(run.started).toEqual([]);
  });

  it('never reopens a hold that was already released', async () => {
    const run = createRun();
    run.hold.status = CreditReservationStatus.RELEASED;

    await expect(
      run.billing.renewAdmission(EXECUTION_ID, ORGANIZATION_ID),
    ).rejects.toBeInstanceOf(WorkflowFundingAdmissionClosedException);
  });
});
