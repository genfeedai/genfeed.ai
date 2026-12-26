import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { GenerationPausedAfterFailuresException } from '@api/collections/credits/services/generation-failure-cap.util';
import { ReservationEvidenceChangedException } from '@api/collections/credits/services/reservation-evidence-changed.exception';
import { runWithStrategyBudgetAttribution } from '@api/collections/credits/services/strategy-budget-attribution.context';
import { MAX_SERIALIZABLE_CONFLICT_ATTEMPTS } from '@api/collections/workflows/utils/serializable-retry.util';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import type { PrismaTransactionClient } from '@api/helpers/utils/transaction/transaction.util';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import {
  ActivitySource,
  CreditReservationStatus,
  Platform,
} from '@genfeedai/contracts';
import { quoteModelBillablePricing } from '@genfeedai/pricing';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

describe('CreditReservationService', () => {
  const prisma = {
    agentStrategy: {
      findFirst: vi.fn(async () => ({
        id: 'strategy-a',
        platforms: ['twitter'],
      })),
    },
    crunGenerationTask: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    contentRun: { findFirst: vi.fn() },
    organization: { findMany: vi.fn() },
    creditReservation: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    creditTransaction: { updateMany: vi.fn() },
    ingredient: {
      findFirst: vi.fn(),
      findMany: vi
        .fn()
        .mockResolvedValue([{ id: 'image', s3Key: 'owned/image.png' }]),
    },
    liveSession: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const logger = createMockLogger();
  const creditBalanceService = {
    applyDelta: vi.fn(),
    getOrCreateBalance: vi.fn(),
    toSnapshot: vi.fn(),
  };
  const creditTransactionsService = {
    createTransactionEntry: vi.fn(),
  };
  const txClient = prisma as unknown as PrismaTransactionClient;
  const transactionUtil = {
    runInTransaction: vi.fn(
      async (fn: (tx: PrismaTransactionClient) => Promise<unknown>) =>
        fn(txClient),
    ),
  };

  const service = new CreditReservationService(
    asPrismaService(prisma),
    logger,
    creditBalanceService as unknown as CreditBalanceService,
    creditTransactionsService as unknown as CreditTransactionsService,
    transactionUtil as unknown as TransactionUtil,
  );

  function mockDueReservations(rows: Array<Record<string, unknown>>): void {
    prisma.creditReservation.findMany.mockImplementation(async (args) =>
      rows.filter((row) => row.organizationId === args.where.organizationId),
    );
  }

  beforeEach(() => {
    prisma.crunGenerationTask.findFirst.mockReset().mockResolvedValue(null);
    prisma.crunGenerationTask.findMany.mockReset().mockResolvedValue([]);
    prisma.organization.findMany
      .mockReset()
      .mockResolvedValue([{ id: 'org_1' }, { id: 'org_2' }]);
    prisma.contentRun.findFirst.mockReset().mockResolvedValue(null);
    prisma.creditReservation.count.mockReset().mockResolvedValue(0);
    prisma.creditReservation.create.mockReset();
    prisma.creditReservation.findFirst.mockReset();
    prisma.creditReservation.findMany.mockReset();
    prisma.creditReservation.update.mockReset();
    prisma.creditReservation.updateMany
      .mockReset()
      .mockResolvedValue({ count: 1 });
    prisma.creditTransaction.updateMany.mockReset();
    prisma.liveSession.updateMany.mockReset().mockResolvedValue({ count: 1 });
    prisma.ingredient.findFirst.mockReset();
    logger.warn.mockReset();
    logger.error.mockReset();
    logger.log.mockReset();
    creditBalanceService.applyDelta.mockReset();
    creditBalanceService.getOrCreateBalance.mockReset();
    creditBalanceService.toSnapshot.mockReset();
    creditTransactionsService.createTransactionEntry.mockReset();
    transactionUtil.runInTransaction.mockClear();
    creditBalanceService.applyDelta.mockResolvedValue({
      available: 80,
      billingAccountId: 'ba_1',
      held: 20,
      id: 'bal_1',
      organizationId: 'org_1',
      settled: 100,
      version: 2,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('applies settlement admission inside the wallet transaction before any debit', async () => {
    prisma.creditReservation.findFirst.mockResolvedValue({
      id: 'hold',
      amount: 1,
      status: 'RESERVED',
      organizationId: 'org_1',
    });
    await expect(
      service.settle(
        {
          organizationId: 'org_1',
          reservationId: 'hold',
          actualAmount: 1,
          actorUserId: 'actor',
          description: 'Agent round',
        },
        async (tx) => {
          expect(tx).toBe(txClient);
          throw new Error('Stop won');
        },
      ),
    ).rejects.toThrow('Stop won');
    expect(creditBalanceService.applyDelta).not.toHaveBeenCalled();
    expect(
      creditTransactionsService.createTransactionEntry,
    ).not.toHaveBeenCalled();
  });

  describe('refunded failure cap', () => {
    const hold = (workloadType: string) => ({
      actorUserId: 'user_1',
      amount: 20,
      billingAccountId: 'ba_1',
      idempotencyKey: `cap-${workloadType}`,
      organizationId: 'org_1',
      workloadType,
    });

    it('refuses a new generation hold while the organization is at the cap and moves no wallet', async () => {
      prisma.creditReservation.findFirst.mockResolvedValue(null);
      prisma.creditReservation.count.mockResolvedValue(200);

      await expect(service.reserve(hold('media-generation'))).rejects.toThrow(
        GenerationPausedAfterFailuresException,
      );
      expect(prisma.creditReservation.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ organizationId: 'org_1' }),
        }),
      );
      expect(creditBalanceService.applyDelta).not.toHaveBeenCalled();
      expect(prisma.creditReservation.create).not.toHaveBeenCalled();
    });

    it('lets a generation hold through below the cap', async () => {
      prisma.creditReservation.findFirst.mockResolvedValue(null);
      prisma.creditReservation.count.mockResolvedValue(199);
      prisma.creditReservation.create.mockRejectedValue(
        new Error('past-the-cap'),
      );

      await expect(service.reserve(hold('media-generation'))).rejects.toThrow(
        'past-the-cap',
      );
    });

    it('does not count failures for a workload that is not a paid generation', async () => {
      prisma.creditReservation.findFirst.mockResolvedValue(null);
      prisma.creditReservation.count.mockResolvedValue(500);
      prisma.creditReservation.create.mockRejectedValue(
        new Error('past-the-cap'),
      );

      await expect(service.reserve(hold('text-generation'))).rejects.toThrow(
        'past-the-cap',
      );

      expect(prisma.creditReservation.count).not.toHaveBeenCalled();
    });
  });

  it('runs internal budget admission in the hold transaction and leaves no wallet hold after rejection', async () => {
    prisma.creditReservation.findFirst.mockResolvedValue(null);
    const admission = vi.fn(async (tx: PrismaTransactionClient) => {
      expect(tx).toBe(txClient);
      throw new Error('monthly_subbudget_exhausted');
    });
    await expect(
      service.reserve(
        {
          organizationId: 'org_1',
          actorUserId: 'user_1',
          billingAccountId: 'ba_1',
          amount: 20,
          idempotencyKey: 'budget-a',
        },
        admission,
      ),
    ).rejects.toThrow('monthly_subbudget_exhausted');
    expect(admission).toHaveBeenCalledOnce();
    expect(creditBalanceService.applyDelta).not.toHaveBeenCalled();
    expect(prisma.creditReservation.create).not.toHaveBeenCalled();
  });
  it('applies the server breakout admission to an existing media credit producer before wallet mutation', async () => {
    prisma.creditReservation.findFirst.mockResolvedValue(null);
    const reject = vi.fn(async (tx: PrismaTransactionClient) => {
      expect(tx).toBe(txClient);
      throw new Error('breakout_current_budget_exhausted');
    });
    await expect(
      runWithStrategyBudgetAttribution(
        txClient,
        {
          version: 1,
          organizationId: 'org_1',
          brandId: 'brand-a',
          strategyId: 'strategy-a',
          platform: Platform.TWITTER,
          format: 'video',
        },
        async () =>
          service.reserve({
            organizationId: 'org_1',
            billingAccountId: 'ba_1',
            brandId: 'brand-a',
            actorUserId: 'user_1',
            amount: 20,
            idempotencyKey: 'media-a',
          }),
        reject,
      ),
    ).rejects.toThrow('breakout_current_budget_exhausted');
    expect(reject).toHaveBeenCalledOnce();
    expect(creditBalanceService.applyDelta).not.toHaveBeenCalled();
    expect(prisma.creditReservation.create).not.toHaveBeenCalled();
  });

  it('captures server strategy allocation on the actual hold and strips forged producer metadata', async () => {
    const scope = {
      version: 1 as const,
      organizationId: 'org_1',
      brandId: 'brand_1',
      strategyId: 'strategy-a',
      platform: Platform.TWITTER,
      format: 'text' as const,
    };
    prisma.creditReservation.findFirst.mockResolvedValue(null);
    prisma.creditReservation.create.mockImplementation(async ({ data }) => ({
      ...data,
      id: 'allocated-hold',
      createdAt: new Date(),
      updatedAt: new Date(),
      settledAmount: null,
      isDeleted: false,
    }));
    const admission = vi.fn(async () => undefined);
    await runWithStrategyBudgetAttribution(txClient, scope, async () => {
      await service.reserve(
        {
          organizationId: scope.organizationId,
          actorUserId: 'user_1',
          brandId: scope.brandId,
          billingAccountId: 'ba_1',
          amount: 20,
          idempotencyKey: 'allocated-a',
          metadata: {
            assetId: 'output-a',
            strategyBudgetAttribution: { forged: true },
          },
        },
        admission,
      );
    });
    expect(admission).toHaveBeenCalledWith(txClient);
    expect(prisma.creditReservation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        metadata: { assetId: 'output-a', strategyBudgetAttribution: scope },
      }),
    });
  });

  it.each(['40001', '40P01'])(
    'retries reservation wallet conflicts with SQLSTATE %s',
    async (sqlState) => {
      prisma.creditReservation.findFirst.mockResolvedValue(null);
      prisma.creditReservation.create.mockResolvedValue({
        id: 'res_retry',
        organizationId: 'org_1',
        billingAccountId: 'ba_1',
        actorUserId: 'user_1',
        amount: 20,
        settledAmount: null,
        status: CreditReservationStatus.RESERVED,
        idempotencyKey: 'retry_1',
        workloadType: null,
        workloadId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        expiresAt: new Date(),
        isDeleted: false,
      });
      creditBalanceService.applyDelta.mockRejectedValueOnce({
        code: 'P2010',
        meta: {
          driverAdapterError: Object.assign(new Error('DriverAdapterError'), {
            cause: { originalCode: sqlState, kind: 'TransactionWriteConflict' },
          }),
        },
      });
      const result = await service.reserve({
        organizationId: 'org_1',
        billingAccountId: 'ba_1',
        actorUserId: 'user_1',
        amount: 20,
        idempotencyKey: 'retry_1',
      });
      expect(result.id).toBe('res_retry');
      expect(transactionUtil.runInTransaction).toHaveBeenCalledTimes(2);
      expect(prisma.creditReservation.create).toHaveBeenCalledTimes(1);
    },
  );

  it('does not retry unrelated raw reservation errors', async () => {
    prisma.creditReservation.findFirst.mockResolvedValue(null);
    const error = { code: 'P2010', meta: { code: '23514' } };
    creditBalanceService.applyDelta.mockRejectedValueOnce(error);
    await expect(
      service.reserve({
        organizationId: 'org_1',
        billingAccountId: 'ba_1',
        actorUserId: 'user_1',
        amount: 20,
        idempotencyKey: 'retry_1',
      }),
    ).rejects.toBe(error);
    expect(transactionUtil.runInTransaction).toHaveBeenCalledTimes(1);
    expect(prisma.creditReservation.create).not.toHaveBeenCalled();
  });

  it.each(['40001', '40P01'])(
    'reports only exhausted wallet conflicts as errors for SQLSTATE %s',
    async (code) => {
      vi.useFakeTimers();
      const levels: string[] = [];
      const log = createMockLogger({
        warn: () => levels.push('warn'),
        error: () => levels.push('error'),
      });
      const transactions = new TransactionUtil(
        asPrismaService({
          $transaction: (
            fn: (tx: PrismaTransactionClient) => Promise<unknown>,
          ) => fn(txClient),
        }),
        log,
      );
      const reservations = new CreditReservationService(
        asPrismaService(prisma),
        log,
        creditBalanceService as unknown as CreditBalanceService,
        creditTransactionsService as unknown as CreditTransactionsService,
        transactions,
      );
      const conflict = Object.assign(new Error('Raw query failed'), {
        code: 'P2010',
        meta: { code },
      });
      const operation = vi
        .fn()
        .mockRejectedValueOnce(conflict)
        .mockResolvedValue('settled');
      const result = reservations.runSerializable(
        'reservation.settle',
        operation,
      );
      await vi.runAllTimersAsync();
      await expect(result).resolves.toBe('settled');
      expect(levels).toEqual(['warn']);

      levels.length = 0;
      const exhausted = expect(
        reservations.runSerializable('reservation.settle', async () => {
          throw conflict;
        }),
      ).rejects.toBe(conflict);
      await vi.runAllTimersAsync();
      await exhausted;
      expect(levels).toEqual([
        ...Array.from(
          { length: MAX_SERIALIZABLE_CONFLICT_ATTEMPTS - 1 },
          () => 'warn',
        ),
        'error',
      ]);
    },
  );

  it('takes the hold once after losing the wallet to sibling turns seven times', async () => {
    vi.useFakeTimers();
    prisma.creditReservation.findFirst.mockResolvedValue(null);
    prisma.creditReservation.create.mockResolvedValue({
      amount: 20,
      billingAccountId: 'ba_1',
      createdAt: new Date(),
      expiresAt: new Date(),
      id: 'res_contended',
      organizationId: 'org_1',
      status: CreditReservationStatus.RESERVED,
      updatedAt: new Date(),
    });
    const conflict = {
      code: 'P2010',
      meta: { driverAdapterError: { cause: { originalCode: '40001' } } },
    };
    for (let lost = 0; lost < 7; lost += 1) {
      creditBalanceService.applyDelta.mockRejectedValueOnce(conflict);
    }

    const result = service.reserve({
      actorUserId: 'user_1',
      amount: 20,
      billingAccountId: 'ba_1',
      idempotencyKey: 'contended_1',
      organizationId: 'org_1',
    });
    const assertion = expect(result).resolves.toMatchObject({
      id: 'res_contended',
    });
    void assertion.catch(() => {});
    await vi.runAllTimersAsync();
    await assertion;
    expect(prisma.creditReservation.create).toHaveBeenCalledTimes(1);
  });

  it('gives up on a wallet that keeps conflicting and holds nothing', async () => {
    vi.useFakeTimers();
    prisma.creditReservation.findFirst.mockResolvedValue(null);
    const error = { code: 'P2010', meta: { code: '40001' } };
    creditBalanceService.applyDelta.mockRejectedValue(error);
    const result = service.reserve({
      organizationId: 'org_1',
      billingAccountId: 'ba_1',
      actorUserId: 'user_1',
      amount: 20,
      idempotencyKey: 'retry_1',
    });
    const assertion = expect(result).rejects.toBe(error);
    void assertion.catch(() => {});
    await vi.runAllTimersAsync();
    await assertion;
    expect(transactionUtil.runInTransaction).toHaveBeenCalledTimes(
      MAX_SERIALIZABLE_CONFLICT_ATTEMPTS,
    );
    expect(prisma.creditReservation.create).not.toHaveBeenCalled();
  });

  it('retries a transaction that could not start without running the operation twice', async () => {
    const startFailure = Object.assign(
      new Error('Unable to start a transaction in the given time.'),
      { code: 'P2028' },
    );
    transactionUtil.runInTransaction.mockRejectedValueOnce(startFailure);
    const operation = vi.fn().mockResolvedValue('settled');

    await expect(
      service.runSerializable('reservation.settle', operation),
    ).resolves.toBe('settled');

    expect(transactionUtil.runInTransaction).toHaveBeenCalledTimes(2);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('rejects settlement above the reserved amount', async () => {
    prisma.creditReservation.findFirst.mockResolvedValue({
      amount: 20,
      billingAccountId: 'ba_1',
      id: 'res_1',
      organizationId: 'org_1',
      status: CreditReservationStatus.RESERVED,
    });

    await expect(
      service.settle({
        actualAmount: 25,
        actorUserId: 'user_1',
        description: 'too much',
        organizationId: 'org_1',
        reservationId: 'res_1',
      }),
    ).rejects.toBeInstanceOf(BusinessLogicException);
    expect(creditBalanceService.applyDelta).not.toHaveBeenCalled();
  });

  it('moves the wallet only after atomically claiming a reserved settlement', async () => {
    prisma.creditReservation.findFirst.mockResolvedValue({
      amount: 20,
      billingAccountId: 'ba_1',
      id: 'res_1',
      organizationId: 'org_1',
      status: CreditReservationStatus.RESERVED,
    });

    await service.settle({
      actualAmount: 15,
      actorUserId: 'user_1',
      description: 'generation complete',
      organizationId: 'org_1',
      reservationId: 'res_1',
    });

    expect(prisma.creditReservation.updateMany).toHaveBeenCalledWith({
      data: {
        settledAmount: 15,
        status: CreditReservationStatus.SETTLED,
      },
      where: {
        id: 'res_1',
        isDeleted: false,
        organizationId: 'org_1',
        status: CreditReservationStatus.RESERVED,
      },
    });
    expect(creditBalanceService.applyDelta).toHaveBeenCalledTimes(1);
  });

  it('persists the brand on the hold when one is supplied', async () => {
    prisma.creditReservation.findFirst.mockResolvedValue(null);
    prisma.creditReservation.create.mockResolvedValue({
      actorUserId: 'user_1',
      amount: 20,
      billingAccountId: 'ba_1',
      brandId: 'brand_1',
      createdAt: new Date(),
      expiresAt: new Date(),
      id: 'res_brand',
      idempotencyKey: 'brand_1',
      isDeleted: false,
      organizationId: 'org_1',
      settledAmount: null,
      status: CreditReservationStatus.RESERVED,
      updatedAt: new Date(),
      workloadId: null,
      workloadType: null,
    });

    const result = await service.reserve({
      actorUserId: 'user_1',
      amount: 20,
      billingAccountId: 'ba_1',
      brandId: 'brand_1',
      idempotencyKey: 'brand_1',
      organizationId: 'org_1',
    });

    expect(prisma.creditReservation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ brandId: 'brand_1' }),
    });
    expect(result.brandId).toBe('brand_1');
  });

  it('copies the hold brand onto the settlement ledger row and its attribution update', async () => {
    prisma.creditReservation.findFirst.mockResolvedValue({
      amount: 20,
      billingAccountId: 'ba_1',
      brandId: 'brand_1',
      id: 'res_1',
      organizationId: 'org_1',
      status: CreditReservationStatus.RESERVED,
    });

    await service.settle({
      actualAmount: 15,
      actorUserId: 'user_1',
      description: 'complete',
      organizationId: 'org_1',
      reservationId: 'res_1',
    });

    expect(
      creditTransactionsService.createTransactionEntry,
    ).toHaveBeenCalledWith(
      'org_1',
      'deduct',
      15,
      expect.any(Number),
      expect.any(Number),
      expect.anything(),
      'complete',
      undefined,
      txClient,
      expect.objectContaining({ brandId: 'brand_1', reservationId: 'res_1' }),
    );
    expect(prisma.creditTransaction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ brandId: 'brand_1' }),
      }),
    );
  });

  it('falls back to the settle input brand when the hold carries none', async () => {
    prisma.creditReservation.findFirst.mockResolvedValue({
      amount: 20,
      billingAccountId: 'ba_1',
      brandId: null,
      id: 'res_1',
      organizationId: 'org_1',
      status: CreditReservationStatus.RESERVED,
    });

    await service.settle({
      actualAmount: 15,
      actorUserId: 'user_1',
      brandId: 'brand_from_input',
      description: 'complete',
      organizationId: 'org_1',
      reservationId: 'res_1',
    });

    expect(
      creditTransactionsService.createTransactionEntry,
    ).toHaveBeenCalledWith(
      'org_1',
      'deduct',
      15,
      expect.any(Number),
      expect.any(Number),
      expect.anything(),
      'complete',
      undefined,
      txClient,
      expect.objectContaining({ brandId: 'brand_from_input' }),
    );
  });

  it.each([null, 'reserved-run'])(
    'preserves transaction attribution when reservation run is %s',
    async (workflowExecutionId) => {
      prisma.creditReservation.findFirst.mockResolvedValue({
        amount: 20,
        billingAccountId: 'ba_1',
        id: 'res_1',
        organizationId: 'org_1',
        status: CreditReservationStatus.RESERVED,
        workflowExecutionId,
        workflowNodeId: workflowExecutionId ? 'reserved-node' : null,
        workflowOperationId: workflowExecutionId ? 'reserved-operation' : null,
      });
      const transaction: Record<string, unknown> = {};
      creditTransactionsService.createTransactionEntry.mockImplementation(
        async () => {
          Object.assign(transaction, {
            workflowExecutionId: 'current-run',
            workflowNodeId: 'current-node',
            workflowOperationId: 'current-operation',
          });
        },
      );
      prisma.creditTransaction.updateMany.mockImplementation(
        async ({ data }) => {
          Object.assign(transaction, data);
          return { count: 1 };
        },
      );
      await service.settle({
        actualAmount: 15,
        actorUserId: 'user_1',
        description: 'complete',
        organizationId: 'org_1',
        reservationId: 'res_1',
      });
      expect(transaction).toMatchObject({
        workflowExecutionId: workflowExecutionId ?? 'current-run',
        workflowNodeId: workflowExecutionId ? 'reserved-node' : 'current-node',
        workflowOperationId: workflowExecutionId
          ? 'reserved-operation'
          : 'current-operation',
      });
    },
  );

  it('treats a settlement claim lost to a concurrent caller as an idempotent replay', async () => {
    prisma.creditReservation.findFirst
      .mockResolvedValueOnce({
        amount: 20,
        billingAccountId: 'ba_1',
        id: 'res_1',
        organizationId: 'org_1',
        status: CreditReservationStatus.RESERVED,
      })
      .mockResolvedValueOnce({
        amount: 20,
        billingAccountId: 'ba_1',
        id: 'res_1',
        organizationId: 'org_1',
        settledAmount: 15,
        status: CreditReservationStatus.SETTLED,
      });
    prisma.creditReservation.updateMany.mockResolvedValueOnce({ count: 0 });
    creditBalanceService.getOrCreateBalance.mockResolvedValue({
      balance: 85,
      billingAccountId: 'ba_1',
      heldAmount: 0,
      id: 'bal_1',
      isDeleted: false,
      organizationId: 'org_1',
      version: 3,
    });
    creditBalanceService.toSnapshot.mockReturnValue({
      available: 85,
      billingAccountId: 'ba_1',
      held: 0,
      id: 'bal_1',
      organizationId: 'org_1',
      settled: 85,
      version: 3,
    });

    await expect(
      service.settle({
        actualAmount: 15,
        actorUserId: 'user_1',
        description: 'generation complete',
        organizationId: 'org_1',
        reservationId: 'res_1',
      }),
    ).resolves.toMatchObject({ settled: 85 });

    expect(creditBalanceService.applyDelta).not.toHaveBeenCalled();
    expect(
      creditTransactionsService.createTransactionEntry,
    ).not.toHaveBeenCalled();
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects an invalid settlement amount of %s',
    async (actualAmount) => {
      prisma.creditReservation.findFirst.mockResolvedValue({
        amount: 20,
        billingAccountId: 'ba_1',
        id: 'res_1',
        organizationId: 'org_1',
        status: CreditReservationStatus.RESERVED,
      });

      await expect(
        service.settle({
          actualAmount,
          actorUserId: 'user_1',
          description: 'invalid amount',
          organizationId: 'org_1',
          reservationId: 'res_1',
        }),
      ).rejects.toBeInstanceOf(BusinessLogicException);
      expect(creditBalanceService.applyDelta).not.toHaveBeenCalled();
    },
  );

  it('scopes reservation identities to the owning organization', async () => {
    prisma.creditReservation.findFirst.mockResolvedValue(null);

    await expect(
      service.settle({
        actualAmount: 10,
        actorUserId: 'user_1',
        description: 'wrong organization',
        organizationId: 'org_2',
        reservationId: 'res_1',
      }),
    ).rejects.toBeInstanceOf(BusinessLogicException);
    expect(prisma.creditReservation.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'res_1',
        isDeleted: false,
        organizationId: 'org_2',
      },
    });
  });

  it.each(['settle', 'release'])(
    'rejects a stale completion snapshot before %s changes the wallet',
    async (action) => {
      const metadata = { completedArtifacts: [] };
      prisma.creditReservation.findFirst.mockResolvedValue({
        id: 'res_1',
        organizationId: 'org_1',
        amount: 12,
        actorUserId: 'user_1',
        billingAccountId: 'ba_1',
        status: CreditReservationStatus.RESERVED,
        metadata: { completedArtifacts: ['late-completion'] },
      });
      prisma.creditReservation.updateMany.mockResolvedValue({ count: 0 });
      const identity = {
        reservationId: 'res_1',
        organizationId: 'org_1',
        expectedReservationMetadata: metadata,
      };
      const result =
        action === 'settle'
          ? service.settle({
              ...identity,
              actualAmount: 4,
              actorUserId: 'user_1',
              description: 'partial',
            })
          : service.release(identity);
      await expect(result).rejects.toBeInstanceOf(
        ReservationEvidenceChangedException,
      );
      expect(prisma.creditReservation.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ metadata: { equals: metadata } }),
        }),
      );
      expect(creditBalanceService.applyDelta).not.toHaveBeenCalled();
      expect(
        creditTransactionsService.createTransactionEntry,
      ).not.toHaveBeenCalled();
    },
  );

  it('scopes each expiry candidate query to its owning organization', async () => {
    mockDueReservations([]);
    await service.expireDue();
    expect(prisma.creditReservation.findMany).toHaveBeenCalledTimes(2);
    expect(
      prisma.creditReservation.findMany.mock.calls.map(
        ([args]) => args.where.organizationId,
      ),
    ).toEqual(['org_1', 'org_2']);
    for (const [args] of prisma.creditReservation.findMany.mock.calls)
      expect(args.where.isDeleted).toBe(false);
  });

  describe('storyboard journal holds', () => {
    const runId = 'run_1';
    const operationId = '11111111-2222-4333-8444-555555555555';
    const storyboardHold = {
      id: 'hold',
      organizationId: 'org_1',
      workloadId: `storyboard-render-${runId}-${operationId}`,
      workloadType: 'generation',
    };

    it('keeps the hold of a live journal operation past its expiry', async () => {
      mockDueReservations([storyboardHold]);
      prisma.contentRun.findFirst.mockResolvedValue({ id: runId });
      const release = vi.spyOn(service, 'release');
      await expect(service.expireDue()).resolves.toBe(0);
      expect(release).not.toHaveBeenCalled();
      expect(prisma.contentRun.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: runId,
            organizationId: 'org_1',
            isDeleted: false,
            OR: [
              {
                config: {
                  path: ['shotRenderOperations'],
                  array_contains: [{ operationId, state: 'pending' }],
                },
              },
              {
                config: {
                  path: ['shotRenderOperations'],
                  array_contains: [{ operationId, state: 'submitted' }],
                },
              },
            ],
          }),
        }),
      );
    });

    it('releases the hold once its operation has a verdict or its run is gone', async () => {
      mockDueReservations([storyboardHold]);
      prisma.contentRun.findFirst.mockResolvedValue(null);
      const release = vi
        .spyOn(service, 'release')
        .mockResolvedValue({} as never);
      await expect(service.expireDue()).resolves.toBe(1);
      expect(release).toHaveBeenCalledExactlyOnceWith({
        organizationId: 'org_1',
        reason: 'expiry',
        reservationId: 'hold',
      });
    });

    it('does not look up a run for an ordinary hold', async () => {
      mockDueReservations([
        { id: 'ordinary', organizationId: 'org_1', workloadId: 'abc' },
      ]);
      vi.spyOn(service, 'release').mockResolvedValue({} as never);
      await expect(service.expireDue()).resolves.toBe(1);
      expect(prisma.contentRun.findFirst).not.toHaveBeenCalled();
    });

    it('reaches reservations behind a full page of held-back holds', async () => {
      const held = Array.from({ length: 100 }, (_, index) => ({
        id: `held_${String(index).padStart(3, '0')}`,
        organizationId: 'org_1',
        workloadId: `storyboard-render-${runId}-${operationId}`,
        workloadType: 'generation',
      }));
      const ordinary = {
        id: 'held_999',
        organizationId: 'org_1',
        workloadId: 'abc',
        workloadType: null,
      };
      prisma.organization.findMany
        .mockReset()
        .mockResolvedValue([{ id: 'org_1' }]);
      prisma.creditReservation.findMany.mockImplementation(async (args) => {
        const after = args.where.id?.gt as string | undefined;
        return [...held, ordinary]
          .filter((row) => !after || row.id > after)
          .slice(0, args.take);
      });
      prisma.contentRun.findFirst.mockImplementation(async () => ({
        id: runId,
      }));
      const release = vi
        .spyOn(service, 'release')
        .mockResolvedValue({} as never);
      await expect(service.expireDue()).resolves.toBe(1);
      expect(release).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ reservationId: 'held_999' }),
      );
    });
  });

  it('settles accepted interpolation at its held quote without releasing it', async () => {
    const reservation = {
      id: 'hold',
      organizationId: 'org_1',
      actorUserId: 'user_1',
      amount: 50,
      workloadType: 'interpolation',
      workloadId: 'asset',
    };
    mockDueReservations([reservation]);
    prisma.ingredient.findFirst.mockResolvedValue({
      metadata: { externalId: 'provider-id', isDeleted: false },
    });
    const settle = vi.spyOn(service, 'settle').mockResolvedValue({} as never);
    const release = vi.spyOn(service, 'release');
    await expect(service.expireDue()).resolves.toBe(1);
    expect(prisma.ingredient.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'asset', organizationId: 'org_1', isDeleted: false },
      }),
    );
    expect(settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        actualAmount: 50,
        actorUserId: 'user_1',
        organizationId: 'org_1',
        reservationId: 'hold',
      }),
    );
    expect(release).not.toHaveBeenCalled();
  });

  it('releases only confirmed failed unaccepted interpolation holds', async () => {
    mockDueReservations([
      {
        id: 'hold',
        organizationId: 'org_1',
        actorUserId: 'user_1',
        amount: 5,
        workloadType: 'interpolation',
        workloadId: 'asset',
      },
    ]);
    prisma.ingredient.findFirst.mockResolvedValue({
      status: 'FAILED',
      metadata: { externalId: null, isDeleted: false },
    });
    const release = vi.spyOn(service, 'release').mockResolvedValue({} as never);
    await expect(service.expireDue()).resolves.toBe(1);
    expect(release).toHaveBeenCalledExactlyOnceWith({
      organizationId: 'org_1',
      reservationId: 'hold',
      reason: 'expiry',
    });
  });

  it.each([null, { metadata: { externalId: null, isDeleted: false } }])(
    'retains unknown or foreign interpolation holds and permits other expiry work',
    async (asset) => {
      const now = new Date('2026-09-24T10:00:00Z');
      mockDueReservations([
        {
          id: 'hold',
          organizationId: 'org_1',
          actorUserId: 'user_1',
          amount: 50,
          workloadType: 'interpolation',
          workloadId: 'asset',
        },
        { id: 'ordinary', organizationId: 'org_2', workloadType: 'generation' },
      ]);
      prisma.ingredient.findFirst.mockResolvedValue(asset);
      const settle = vi.spyOn(service, 'settle');
      const release = vi
        .spyOn(service, 'release')
        .mockResolvedValue({} as never);
      await expect(service.expireDue(now)).resolves.toBe(1);
      expect(release).toHaveBeenCalledExactlyOnceWith({
        organizationId: 'org_2',
        reason: 'expiry',
        reservationId: 'ordinary',
      });
      expect(settle).not.toHaveBeenCalled();
      expect(prisma.creditReservation.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'hold',
          organizationId: 'org_1',
          isDeleted: false,
          status: CreditReservationStatus.RESERVED,
        },
        data: { expiresAt: new Date('2026-09-24T11:00:00Z') },
      });
      expect(logger.warn).toHaveBeenCalledWith(
        'Interpolation hold requires operator reconciliation',
        expect.objectContaining({ reservationId: 'hold' }),
      );
    },
  );

  it('settles a due live-session reservation at the reserved ceiling', async () => {
    const reserved = {
      actorUserId: 'user_1',
      amount: 24300,
      billingAccountId: 'ba_1',
      id: 'res_live',
      organizationId: 'org_1',
      status: CreditReservationStatus.RESERVED,
      workloadType: 'live-session',
    };
    mockDueReservations([reserved]);
    prisma.creditReservation.findFirst.mockResolvedValue(reserved);
    const settle = vi.spyOn(service, 'settle').mockResolvedValue({} as never);

    await expect(service.expireDue()).resolves.toBe(1);
    expect(settle).toHaveBeenCalledWith(
      expect.objectContaining({
        actualAmount: 24300,
        reservationId: 'res_live',
      }),
    );
    expect(prisma.liveSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          settledCredits: 24300,
          status: 'TERMINATED',
          terminateReason: 'ceiling',
        }),
        where: expect.objectContaining({
          organizationId: 'org_1',
          reservationId: 'res_live',
        }),
      }),
    );
  });

  it('continues expiring later reservations when one tenant fails', async () => {
    mockDueReservations([
      { id: 'res_1', organizationId: 'org_1' },
      { id: 'res_2', organizationId: 'org_2' },
    ]);
    const release = vi
      .spyOn(service, 'release')
      .mockRejectedValueOnce(new Error('wallet unavailable'))
      .mockResolvedValueOnce({} as never);

    await expect(service.expireDue()).resolves.toBe(1);

    expect(release).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith(
      'Credit reservation expiry failed',
      expect.any(Error),
      { organizationId: 'org_1', reservationId: 'res_1' },
    );
  });

  it.each([
    'media-generation',
    'media-generation-group',
    'workflow-generation',
  ])(
    'leaves %s holds to their evidence reconciler at expiry',
    async (workloadType) => {
      mockDueReservations([
        {
          id: 'media-hold',
          organizationId: 'org_1',
          workloadType,
        },
      ]);
      const release = vi.spyOn(service, 'release');
      await service.expireDue();
      expect(release).not.toHaveBeenCalled();
      expect(prisma.creditReservation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: [
              { workloadType: null },
              {
                workloadType: {
                  notIn: [
                    'media-generation',
                    'media-generation-group',
                    'workflow-generation',
                  ],
                },
              },
            ],
          }),
        }),
      );
    },
  );

  describe('owed settlements', () => {
    const owed = {
      actualCredits: 12,
      actorUserId: 'user_1',
      description: 'Managed inference image',
      settlementIdempotencyKey: 'managed-inference:work_1:settled',
      source: ActivitySource.IMAGE_GENERATION,
    };
    const owedHold = {
      actorUserId: 'user_1',
      amount: 20,
      id: 'res_1',
      metadata: { owedSettlement: owed, purpose: 'text' },
      organizationId: 'org_1',
      workloadId: 'work_1',
      workloadType: 'managed-inference',
    };

    it('keeps the owed charge on the open hold and makes it due now', async () => {
      const now = new Date('2026-12-20T20:00:00.000Z');
      prisma.creditReservation.findFirst.mockResolvedValue({
        ...owedHold,
        metadata: { purpose: 'text' },
        status: CreditReservationStatus.RESERVED,
      });

      await expect(
        service.recordOwedSettlement(
          { organizationId: 'org_1', owed, reservationId: 'res_1' },
          now,
        ),
      ).resolves.toBe(true);

      expect(prisma.creditReservation.updateMany).toHaveBeenCalledWith({
        data: {
          expiresAt: now,
          metadata: { owedSettlement: owed, purpose: 'text' },
        },
        where: expect.objectContaining({
          id: 'res_1',
          isDeleted: false,
          organizationId: 'org_1',
          status: CreditReservationStatus.RESERVED,
        }),
      });
    });

    it.each([
      [
        'a hold that is no longer open',
        { status: CreditReservationStatus.SETTLED },
      ],
      [
        'a charge above what the hold took',
        { amount: 10, status: CreditReservationStatus.RESERVED },
      ],
    ])('keeps nothing on %s', async (_case, row) => {
      prisma.creditReservation.findFirst.mockResolvedValue({
        ...owedHold,
        metadata: null,
        ...row,
      });

      await expect(
        service.recordOwedSettlement({
          organizationId: 'org_1',
          owed,
          reservationId: 'res_1',
        }),
      ).resolves.toBe(false);
      expect(prisma.creditReservation.updateMany).not.toHaveBeenCalled();
    });

    it('charges an owed hold at expiry under the key its work would have used', async () => {
      mockDueReservations([owedHold]);
      const settle = vi.spyOn(service, 'settle').mockResolvedValue({} as never);
      const release = vi.spyOn(service, 'release');

      await expect(service.expireDue()).resolves.toBe(1);

      expect(settle).toHaveBeenCalledWith({
        actorUserId: 'user_1',
        actualAmount: 12,
        description: 'Managed inference image',
        organizationId: 'org_1',
        reservationId: 'res_1',
        settlementIdempotencyKey: 'managed-inference:work_1:settled',
        source: ActivitySource.IMAGE_GENERATION,
      });
      expect(release).not.toHaveBeenCalled();
    });

    it('gives an owed hold back when a retry of the same work was already charged', async () => {
      mockDueReservations([owedHold]);
      vi.spyOn(service, 'settle').mockRejectedValue(
        Object.assign(new Error('Unique constraint'), { code: 'P2002' }),
      );
      const release = vi
        .spyOn(service, 'release')
        .mockResolvedValue({} as never);

      await expect(service.expireDue()).resolves.toBe(1);

      expect(release).toHaveBeenCalledWith({
        organizationId: 'org_1',
        reason: 'expiry',
        reservationId: 'res_1',
      });
    });

    it('keeps an owed hold for the next sweep when its charge fails', async () => {
      mockDueReservations([owedHold]);
      vi.spyOn(service, 'settle').mockRejectedValue(
        new Error('wallet unavailable'),
      );
      const release = vi.spyOn(service, 'release');

      await expect(service.expireDue()).resolves.toBe(0);

      expect(release).not.toHaveBeenCalled();
    });

    it('still gives back an expired hold that owes nothing', async () => {
      mockDueReservations([{ ...owedHold, metadata: { purpose: 'text' } }]);
      const settle = vi.spyOn(service, 'settle');
      const release = vi
        .spyOn(service, 'release')
        .mockResolvedValue({} as never);

      await expect(service.expireDue()).resolves.toBe(1);

      expect(settle).not.toHaveBeenCalled();
      expect(release).toHaveBeenCalledWith({
        organizationId: 'org_1',
        reason: 'expiry',
        reservationId: 'res_1',
      });
    });
  });

  describe('bindOutput', () => {
    const pool = (overrides: Record<string, unknown> = {}) => ({
      actorUserId: 'user_1',
      amount: 9,
      billingAccountId: 'ba_1',
      createdAt: new Date('2026-09-29T00:00:00Z'),
      description: 'Music generation',
      expiresAt: new Date('2026-09-29T02:00:00Z'),
      id: 'pool_1',
      idempotencyKey: 'generation:req_1',
      isDeleted: false,
      metadata: { marginMultiplier: 3.33 },
      organizationId: 'org_1',
      settledAmount: null,
      source: 'music-generation',
      status: CreditReservationStatus.RESERVED,
      updatedAt: new Date('2026-09-29T00:00:00Z'),
      workloadId: 'req_1',
      workloadType: 'generation',
      ...overrides,
    });
    const bindInput = {
      amount: 3,
      expiresAt: new Date('2026-09-29T02:00:00Z'),
      metadata: { assetId: 'ing_1' },
      organizationId: 'org_1',
      reservationId: 'pool_1',
      workloadId: 'ing_1',
    };

    it('moves one output share from the pool into its own hold without changing the wallet hold', async () => {
      prisma.creditReservation.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(pool());
      prisma.creditReservation.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) =>
          pool({ ...data, id: 'hold_1', metadata: data.metadata }),
      );

      const hold = await service.bindOutput(bindInput);

      expect(prisma.creditReservation.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: { amount: 6 } }),
      );
      expect(prisma.creditReservation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          amount: 3,
          description: 'Music generation',
          idempotencyKey: 'media-generation:ing_1',
          source: 'music-generation',
          workloadId: 'ing_1',
          workloadType: 'media-generation',
        }),
      });
      expect(hold.metadata).toEqual({
        assetId: 'ing_1',
        marginMultiplier: 3.33,
      });
      expect(creditBalanceService.applyDelta).not.toHaveBeenCalled();
    });

    const boundBrand = async (
      requestHold: Record<string, unknown>,
      input: Partial<Parameters<typeof service.bindOutput>[0]> = {},
    ) => {
      prisma.creditReservation.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(pool(requestHold));
      prisma.creditReservation.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) =>
          pool({ ...data, id: 'hold_1' }),
      );
      await service.bindOutput({ ...bindInput, ...input });
      return prisma.creditReservation.create.mock.calls[0]?.[0].data.brandId;
    };
    /** The output row, visible only to its own organization. */
    const storeOutput = (organizationId: string) =>
      prisma.ingredient.findFirst.mockImplementation(async ({ where }) =>
        where.id === 'ing_1' &&
        where.organizationId === organizationId &&
        where.isDeleted === false
          ? { brandId: 'brand_media' }
          : null,
      );

    it('files the output hold under the brand that owns the output, not the selected one', async () => {
      storeOutput('org_1');
      expect(await boundBrand({ brandId: 'brand_selected' })).toBe(
        'brand_media',
      );
    });

    it("never takes the brand of another organization's output", async () => {
      storeOutput('org_2');
      expect(await boundBrand({ brandId: 'brand_selected' })).toBe(
        'brand_selected',
      );
    });

    it('keeps a strategy hold with the brand whose budget admitted it', async () => {
      storeOutput('org_1');
      expect(
        await boundBrand({
          brandId: 'brand_strategy',
          metadata: {
            strategyBudgetAttribution: {
              brandId: 'brand_strategy',
              format: 'video',
              organizationId: 'org_1',
              platform: Platform.TWITTER,
              strategyId: 'strategy-a',
              version: 1,
            },
          },
        }),
      ).toBe('brand_strategy');
    });

    it('keeps the request brand for a workload that is not a media output', async () => {
      storeOutput('org_1');
      expect(
        await boundBrand(
          { brandId: 'brand_selected' },
          { workloadType: 'text-generation' },
        ),
      ).toBe('brand_selected');
    });

    it('carves a text dispatch hold under its own workload type', async () => {
      prisma.creditReservation.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(pool({ amount: 6, workloadId: 'run_1' }));
      prisma.creditReservation.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) =>
          pool({ ...data, id: 'hold_text_1', metadata: data.metadata }),
      );

      await service.bindOutput({
        ...bindInput,
        amount: 2,
        workloadId: 'run_1:0',
        workloadType: 'text-generation',
      });

      expect(prisma.creditReservation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          amount: 2,
          idempotencyKey: 'text-generation:run_1:0',
          workloadId: 'run_1:0',
          workloadType: 'text-generation',
        }),
      });
      expect(creditBalanceService.applyDelta).not.toHaveBeenCalled();
    });

    it('retires float dust within tolerance onto the output hold', async () => {
      const dust = 1e-12;
      const poolAmount = 3 + dust;
      prisma.creditReservation.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(pool({ amount: poolAmount }));
      prisma.creditReservation.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) =>
          pool({ ...data, id: 'hold_1', metadata: data.metadata }),
      );

      const hold = await service.bindOutput(bindInput);

      expect(prisma.creditReservation.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { amount: 0, status: CreditReservationStatus.RELEASED },
        }),
      );
      expect(prisma.creditReservation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ amount: poolAmount }),
      });
      expect(hold.amount).toBe(poolAmount);
      expect(creditBalanceService.applyDelta).not.toHaveBeenCalled();
    });

    it('keeps a remainder above the bind tolerance reserved on the pool', async () => {
      const remainder = 1e-5;
      const poolAmount = 3 + remainder;
      prisma.creditReservation.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(pool({ amount: poolAmount }));
      prisma.creditReservation.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) =>
          pool({ ...data, id: 'hold_1', metadata: data.metadata }),
      );

      await service.bindOutput(bindInput);

      expect(prisma.creditReservation.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: { amount: poolAmount - 3 } }),
      );
      expect(prisma.creditReservation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ amount: 3 }),
      });
    });

    it('retires the pool when its last share is bound', async () => {
      prisma.creditReservation.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(pool({ amount: 3 }));
      prisma.creditReservation.create.mockResolvedValue(
        pool({ amount: 3, id: 'hold_1', workloadType: 'media-generation' }),
      );

      await service.bindOutput(bindInput);

      expect(prisma.creditReservation.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { amount: 0, status: CreditReservationStatus.RELEASED },
        }),
      );
    });

    it('returns the existing hold when the same output is bound twice', async () => {
      prisma.creditReservation.findFirst.mockResolvedValueOnce(
        pool({ amount: 3, id: 'hold_1', workloadType: 'media-generation' }),
      );

      const hold = await service.bindOutput(bindInput);

      expect(hold.id).toBe('hold_1');
      expect(prisma.creditReservation.updateMany).not.toHaveBeenCalled();
      expect(prisma.creditReservation.create).not.toHaveBeenCalled();
    });

    it('replays a simultaneous bind after a unique-key conflict without moving funds twice', async () => {
      transactionUtil.runInTransaction.mockRejectedValueOnce({ code: 'P2002' });
      prisma.creditReservation.findFirst.mockResolvedValue(
        pool({ amount: 3, id: 'hold_1', workloadType: 'media-generation' }),
      );
      await expect(service.bindOutput(bindInput)).resolves.toMatchObject({
        id: 'hold_1',
        amount: 3,
      });
      expect(creditBalanceService.applyDelta).not.toHaveBeenCalled();
    });

    it('rejects a share larger than what the pool has left', async () => {
      prisma.creditReservation.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(pool({ amount: 2 }));

      await expect(service.bindOutput(bindInput)).rejects.toMatchObject({
        errorCode: 'BIND_EXCEEDS_RESERVATION',
      });
      expect(prisma.creditReservation.create).not.toHaveBeenCalled();
    });

    it('refuses to bind from a pool that is no longer reserved', async () => {
      prisma.creditReservation.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(
          pool({ status: CreditReservationStatus.RELEASED }),
        );

      await expect(service.bindOutput(bindInput)).rejects.toThrow();
      expect(prisma.creditReservation.create).not.toHaveBeenCalled();
    });
  });
  it.each([
    'pending',
    'ambiguous',
    'missing',
    'mismatch',
    'foreign',
    'conflict',
  ])(
    'direct wallet settlement denies %s Crun proof before any financial write',
    async (scenario) => {
      const priced = quoteModelBillablePricing(
        billableProfile({
          key: 'crun/google/nano-banana-pro',
          provider: 'crun',
          cost: 3,
        }),
        {
          modelKey: 'crun/google/nano-banana-pro',
          provider: 'crun',
          outputs: 1,
          requests: 1,
        },
        1,
        new Date().toISOString(),
      );
      if (priced.status !== 'priced') throw new Error('Invalid fixture');
      const quote = {
        ...priced.snapshot,
        providerQuote: {
          provider: 'crun',
          estimated: false,
          providerCreditsPerTask: '8',
          quoteHash: 'a'.repeat(64),
          inputHash: 'b'.repeat(64),
          contractVersion: 'v1',
          creditsPerUsd: '1000',
          acquisitionRateVersion: 'fixture-rate',
          credentialSource: 'hosted',
          credentialId: null,
          credentialFingerprint: 'c'.repeat(64),
        },
      };
      const task = {
        id: 'task',
        ingredientId: 'image',
        reservationId: 'res_1',
        organizationId: 'org_1',
        userId: scenario === 'foreign' ? 'foreign-user' : 'user_1',
        modelKey: quote.modelKey,
        inputHash: quote.providerQuote.inputHash,
        contractVersion: 'v1',
        credentialFingerprint: quote.providerQuote.credentialFingerprint,
        credentialId: null,
        credentialSource: 'hosted',
        fundingBinding: { kind: 'reservation' },
        quoteSnapshot: quote,
        outputIndex: 0,
        state:
          scenario === 'pending'
            ? 'pending'
            : scenario === 'ambiguous'
              ? 'submitting'
              : 'provider-success',
        providerTaskId: scenario === 'ambiguous' ? null : 'opaque',
        terminalReceipt: {
          status: 'success',
          credits: scenario === 'mismatch' ? '9' : '8',
        },
        vendorCostRecordedAt: new Date(),
        mediaPersistedAt: new Date(),
        recoveryCode:
          scenario === 'conflict' ? 'CRUN_TERMINAL_RECEIPT_CONFLICT' : null,
      };
      prisma.crunGenerationTask.findMany.mockResolvedValue(
        scenario === 'missing' ? [] : [task],
      );
      prisma.creditReservation.findFirst.mockResolvedValue({
        id: 'res_1',
        organizationId: 'org_1',
        actorUserId: 'user_1',
        workloadId: 'image',
        workloadType: 'media-generation',
        amount: 3,
        status: CreditReservationStatus.RESERVED,
        metadata: { modelQuote: quote },
      });
      await expect(
        service.settle({
          organizationId: 'org_1',
          reservationId: 'res_1',
          actorUserId: 'user_1',
          actualAmount: 3,
          description: 'Fixture settlement',
        }),
      ).rejects.toThrow('Crun settlement proof is incomplete');
      expect(prisma.creditReservation.updateMany).not.toHaveBeenCalled();
      expect(creditBalanceService.applyDelta).not.toHaveBeenCalled();
      expect(
        creditTransactionsService.createTransactionEntry,
      ).not.toHaveBeenCalled();
    },
  );
});
