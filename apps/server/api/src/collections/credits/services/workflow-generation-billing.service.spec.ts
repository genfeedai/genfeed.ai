import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { WorkflowGenerationBillingService } from '@api/collections/credits/services/workflow-generation-billing.service';
import { WorkflowFundingAdmissionClosedException } from '@api/exceptions/business-logic.exception';
import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import { applyWorkflowOperationEvidence } from '@api/helpers/utils/credits/workflow-generation-evidence.util';
import {
  settledMediaFunding,
  workflowFundingFixture,
} from '@api/helpers/utils/credits/workflow-generation-funding.fixture';
import {
  CreditReservationStatus,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import type {
  WorkflowExecutionGenerationBilling,
  WorkflowGenerationProviderEvidence,
} from '@genfeedai/contracts/interfaces/billing';
import type { Prisma } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
const now = new Date('2026-09-30T00:01:00.000Z');
function fixture(funding = workflowFundingFixture()) {
  const execution = {
    userId: funding.manifest.actorUserId,
    workflowVersionId: funding.manifest.workflowVersionId,
    status: WorkflowExecutionStatus.RUNNING,
    generationBilling: funding,
  };
  let isDeleted = true;
  let isPurged = false;
  const hold = {
    id: 'hold-execution-a',
    actorUserId: 'user-a',
    amount: 6,
    idempotencyKey: 'workflow-generation:execution-a',
    organizationId: 'org-a',
    workloadType: 'workflow-generation',
    workloadId: 'execution-a',
    status: CreditReservationStatus.RESERVED,
    metadata: { originalAudit: { keep: true }, workflowFunding: funding },
  };
  const prisma = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    workflowExecution: {
      findFirst: vi.fn(async (input: { where: { isDeleted: boolean } }) =>
        !isPurged && input.where.isDeleted === isDeleted ? execution : null,
      ),
      updateMany: vi.fn(
        async (input: {
          where: { isDeleted: boolean };
          data: { generationBilling: WorkflowExecutionGenerationBilling };
        }) => {
          if (isPurged || input.where.isDeleted !== isDeleted)
            return { count: 0 };
          execution.generationBilling = input.data.generationBilling;
          return { count: 1 };
        },
      ),
    },
    creditReservation: {
      findFirst: vi.fn(async () => hold),
      updateMany: vi.fn(
        async (input: { data: { metadata: typeof hold.metadata } }) => {
          hold.metadata = input.data.metadata;
          return { count: 1 };
        },
      ),
    },
    $transaction: vi.fn(
      async (operation: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
        operation(prisma as unknown as Prisma.TransactionClient),
    ),
  };
  const credits = {
    findReservationForWorkload: vi.fn().mockResolvedValue(null),
    reserveCredits: vi.fn(async () => {
      isDeleted = true;
      return hold;
    }),
    releaseReservation: vi.fn(async () => {
      hold.status = CreditReservationStatus.RELEASED;
    }),
    settleReservation: vi.fn(async () => {
      hold.status = CreditReservationStatus.SETTLED;
    }),
  };
  const service = new WorkflowGenerationBillingService(
    asPrismaService(prisma),
    credits as unknown as CreditsUtilsService,
    createMockLogger(),
  );
  return {
    service,
    prisma,
    credits,
    hold,
    execution,
    tx: prisma as unknown as Prisma.TransactionClient,
    setLive: () => {
      isDeleted = false;
    },
    setPurged: () => {
      isPurged = true;
    },
  };
}
function preparing(): WorkflowExecutionGenerationBilling {
  return {
    ...workflowFundingFixture(),
    state: 'preparing',
    reservationId: null,
  };
}
/** A run whose media funds its own output holds, so its run-level hold is zero. */
function withoutHold(
  changes: Partial<WorkflowExecutionGenerationBilling> = {},
): WorkflowExecutionGenerationBilling {
  const funding = workflowFundingFixture();
  const manifest = { ...funding.manifest, allocations: [] };
  return {
    ...funding,
    manifest,
    manifestHash: quoteSnapshotHash(manifest),
    holdAmount: '0',
    operations: [],
    reservationId: null,
    ...changes,
  };
}
function submitted(): WorkflowExecutionGenerationBilling {
  let plan = workflowFundingFixture();
  const operationId = plan.manifest.allocations[0].operationId;
  plan = applyWorkflowOperationEvidence(
    plan,
    { operationId, phase: 'claimed', claimId: 'claim-a' },
    now,
  );
  return applyWorkflowOperationEvidence(
    plan,
    {
      operationId,
      phase: 'submission-intent',
      intentId: operationId,
      observedAt: now.toISOString(),
    },
    now,
  );
}

describe('WorkflowGenerationBillingService recovery', () => {
  it('reattaches a preparing hold after deletion and CAS-releases only unsubmitted work', async () => {
    const state = fixture(preparing());
    await state.service.reconcileReservation(state.hold.id, 'org-a', now);
    expect(state.hold.metadata.originalAudit).toEqual({ keep: true });
    expect(state.hold.metadata.workflowFunding).toMatchObject({
      state: 'funded',
      reservationId: state.hold.id,
      dispatchClosed: true,
    });
    expect(
      state.hold.metadata.workflowFunding.operations.every(
        (item) => item.phase === 'unsubmitted',
      ),
    ).toBe(true);
    expect(state.prisma.workflowExecution.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'execution-a', organizationId: 'org-a', isDeleted: true },
      }),
    );
    expect(state.credits.releaseReservation).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        reservationId: state.hold.id,
        organizationId: 'org-a',
        expectedReservationMetadata: state.hold.metadata,
      }),
    );
  });
  it('gives the funding transaction a budget longer than Prisma default so lock waits do not expire it', async () => {
    const state = fixture(preparing());
    await state.service.reconcileReservation(state.hold.id, 'org-a', now);

    expect(state.prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({
        isolationLevel: 'Serializable',
        maxWait: 10_000,
        timeout: 30_000,
      }),
    );
  });

  it('retries a funding write conflict with a delay and gives up after ten tries', async () => {
    vi.useFakeTimers();
    try {
      const conflict = Object.assign(new Error('write conflict'), {
        code: 'P2034',
      });
      const state = fixture(preparing());
      const real = state.prisma.$transaction.getMockImplementation();
      let tries = 0;
      state.prisma.$transaction.mockImplementation(async (...args) => {
        tries += 1;
        if (tries <= 9) throw conflict;
        return (real as (...inner: unknown[]) => Promise<unknown>)(...args);
      });

      const settled = state.service.reconcileReservation(
        state.hold.id,
        'org-a',
        now,
      );
      await vi.advanceTimersByTimeAsync(0);
      const triesBeforeAnyDelay = tries;
      await vi.advanceTimersByTimeAsync(30_000);
      await settled;

      expect({ tries, triesBeforeAnyDelay }).toEqual({
        tries: 10,
        triesBeforeAnyDelay: 1,
      });

      const exhausted = fixture(preparing());
      let exhaustedTries = 0;
      exhausted.prisma.$transaction.mockImplementation(async () => {
        exhaustedTries += 1;
        throw conflict;
      });
      const failure = exhausted.service.reconcileReservation(
        exhausted.hold.id,
        'org-a',
        now,
      );
      const outcome = failure.then(
        () => 'resolved',
        (error: unknown) => error,
      );
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await outcome).toBe(conflict);
      expect(exhaustedTries).toBe(10);
    } finally {
      vi.useRealTimers();
    }
  });

  it('recovers deletion between reserve commit and attachment instead of stranding its hold', async () => {
    const state = fixture(preparing());
    state.setLive();
    await expect(
      state.service.recoverPreparation('execution-a', 'org-a'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        detail: expect.stringContaining('unavailable'),
      }),
    });
    expect(state.credits.reserveCredits).toHaveBeenCalledWith(
      expect.objectContaining({ workflowExecutionId: 'execution-a' }),
    );
    expect(state.hold.status).toBe(CreditReservationStatus.RELEASED);
    expect(state.hold.metadata.workflowFunding.dispatchClosed).toBe(true);
  });
  it('retains deleted submitted work and settles an actual late completion from reservation proof', async () => {
    const state = fixture(submitted());
    await state.service.reconcileReservation(state.hold.id, 'org-a', now);
    expect(state.credits.releaseReservation).not.toHaveBeenCalled();
    expect(state.credits.settleReservation).not.toHaveBeenCalled();
    expect(state.hold.metadata.workflowFunding.operations[0].phase).toBe(
      'submission-intent',
    );
    const operationId =
      state.hold.metadata.workflowFunding.manifest.allocations[0].operationId;
    await state.service.recordOperationProof(state.tx, 'execution-a', 'org-a', {
      operationId,
      phase: 'completed',
      intentId: operationId,
      proofId: 'durable-callback',
      observedAt: '2026-10-02T00:00:00.000Z',
      artifacts: [
        {
          ingredientId: 'asset-a',
          assetKey: 'durable/video.mp4',
          role: 'primary',
        },
      ],
      completion: { completedOutputs: 1, successfulRequests: 1 },
    });
    await state.service.settleExecution('execution-a', 'org-a');
    expect(state.credits.settleReservation).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        actualAmount: 5,
        reservationId: state.hold.id,
        organizationId: 'org-a',
        metadata: expect.objectContaining({
          assetId: 'asset-a',
          workflowOperations: [
            expect.objectContaining({ nodeId: 'video', credits: 5 }),
            expect.objectContaining({ nodeId: 'image', credits: 0 }),
          ],
        }),
      }),
    );
    expect(state.credits.releaseReservation).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    'retains immutable financial evidence after hard purge (submitted=%s)',
    async (isSubmitted) => {
      const state = fixture(isSubmitted ? submitted() : preparing());
      state.setPurged();
      await state.service.reconcileReservation(state.hold.id, 'org-a', now);
      expect(state.prisma.workflowExecution.updateMany).not.toHaveBeenCalled();
      expect(state.hold.metadata.workflowFunding.dispatchClosed).toBe(true);
      expect(state.credits.releaseReservation).toHaveBeenCalledTimes(
        isSubmitted ? 0 : 1,
      );
    },
  );
  it.each(['claimed', 'submission-intent'] as const)(
    'cannot smuggle %s through callback proof to bypass claim fencing',
    async (phase) => {
      const state = fixture(submitted());
      const operationId =
        state.hold.metadata.workflowFunding.manifest.allocations[0].operationId;
      await expect(
        state.service.recordOperationProof(state.tx, 'execution-a', 'org-a', {
          operationId,
          phase,
          claimId: 'old-worker',
          intentId: operationId,
          observedAt: now.toISOString(),
        } as unknown as WorkflowGenerationProviderEvidence),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          detail: expect.stringContaining('cannot authorize provider dispatch'),
        }),
      });
      expect(state.prisma.$queryRaw).not.toHaveBeenCalled();
      expect(state.prisma.creditReservation.updateMany).not.toHaveBeenCalled();
    },
  );
  it('returns the funded plan of a failed run that holds no credits, without reopening dispatch', async () => {
    const plan = withoutHold({ dispatchClosed: true });
    const state = fixture(plan);
    state.setLive();
    state.execution.status = WorkflowExecutionStatus.FAILED;

    await expect(
      state.service.recoverPreparation('execution-a', 'org-a'),
    ).resolves.toEqual(plan);

    expect(state.execution).toMatchObject({
      generationBilling: plan,
      status: WorkflowExecutionStatus.FAILED,
    });
    // Nothing new can be claimed, so a late callback cannot start paid work.
    await expect(
      state.service.admitNode(
        state.tx,
        'execution-a',
        'org-a',
        'video',
        'claim-a',
      ),
    ).rejects.toBeInstanceOf(WorkflowFundingAdmissionClosedException);
  });
  it('refuses to fund a failed run whose plan is still preparing', async () => {
    const plan = withoutHold({ state: 'preparing' });
    const state = fixture(plan);
    state.setLive();
    state.execution.status = WorkflowExecutionStatus.FAILED;

    await expect(
      state.service.recoverPreparation('execution-a', 'org-a'),
    ).rejects.toMatchObject({
      response: {
        detail: 'Workflow funding execution identity is unavailable',
      },
    });
    expect(state.execution.generationBilling).toEqual(plan);
  });
});

describe('WorkflowGenerationBillingService resume after a credit shortfall', () => {
  // The same run, with the lip-sync step that holds its own credits.
  function stopped(phases?: ('completed' | 'unsubmitted')[]) {
    const plan = settledMediaFunding(phases);
    const manifest = {
      ...plan.manifest,
      selectedNodeIds: [...plan.manifest.selectedNodeIds, 'lip-sync'],
    };
    const state = fixture({
      ...plan,
      manifest,
      manifestHash: quoteSnapshotHash(manifest),
    });
    state.setLive();
    state.hold.status = CreditReservationStatus.SETTLED;
    const admit = (nodeId: string) =>
      state.service.admitNode(state.tx, 'execution-a', 'org-a', nodeId, 'new');
    const submit = (operationId: string, fingerprint?: string) =>
      state.service.recordSubmissionIntent(
        state.tx,
        'execution-a',
        'org-a',
        operationId,
        fingerprint,
        'new',
      );
    const resume = (isMember = true) =>
      state.service.recordResume('execution-a', 'org-a', isMember);
    return { ...state, admit, resume, submit };
  }

  it('lets a person start the unpaid step and keeps the paid media refused', async () => {
    const state = stopped();
    await expect(state.admit('lip-sync')).rejects.toBeInstanceOf(
      WorkflowFundingAdmissionClosedException,
    );

    await state.resume();

    await expect(state.admit('lip-sync')).resolves.toBeUndefined();
    await expect(state.submit('lip-sync-operation')).resolves.toBeUndefined();
    await expect(
      state.service.renewAdmission('execution-a', 'org-a'),
    ).resolves.toBeUndefined();
    await expect(state.admit('video')).rejects.toBeInstanceOf(
      WorkflowFundingAdmissionClosedException,
    );
    const { dispatch, operationId } =
      state.execution.generationBilling.manifest.allocations[0];
    await expect(
      state.submit(operationId, dispatch.billableFingerprint),
    ).rejects.toThrow();
    // The clip is not held or charged again.
    expect(state.credits.reserveCredits).not.toHaveBeenCalled();
    expect(state.credits.settleReservation).not.toHaveBeenCalled();
  });

  it('takes the permission back when the run ends or a callback restarts it', async () => {
    const ended = stopped();
    await ended.resume();
    await ended.service.closeExecution('execution-a', 'org-a');
    await expect(ended.admit('lip-sync')).rejects.toBeInstanceOf(
      WorkflowFundingAdmissionClosedException,
    );

    const restarted = stopped();
    await restarted.resume();
    await restarted.resume(false);
    await expect(restarted.admit('lip-sync')).rejects.toBeInstanceOf(
      WorkflowFundingAdmissionClosedException,
    );
  });

  it('keeps a run closed when some of its media was never delivered', async () => {
    const state = stopped(['completed', 'unsubmitted']);
    await state.resume();
    await expect(state.admit('lip-sync')).rejects.toBeInstanceOf(
      WorkflowFundingAdmissionClosedException,
    );
  });
});

describe('WorkflowGenerationBillingService.assertRunAffordable', () => {
  const { allocations } = workflowFundingFixture().manifest;
  const check = (available: number, lipSyncCredits: number) => {
    const state = fixture();
    Object.assign(state.credits, {
      getOrganizationCreditsBalance: async () => available,
    });
    return state.service.assertRunAffordable(
      'org-a',
      allocations,
      lipSyncCredits,
    );
  };

  it('counts the lip-sync after the media, and leaves other runs to their hold', async () => {
    await expect(check(35.9, 30)).rejects.toMatchObject({
      errorCode: 'INSUFFICIENT_CREDITS',
    });
    await expect(check(36, 30)).resolves.toBeUndefined();
    await expect(check(0, 0)).resolves.toBeUndefined();
  });
});
