import type { OwedSettlement } from '@api/collections/credits/interfaces/owed-settlement.interface';
import {
  ACCOUNT,
  BRAND,
  type CreditsWorld,
  createCreditsWorld,
  MEMBER,
  NOW,
  ORG,
  SISTER_ORG,
} from '@api/collections/credits/services/credits.world.testing';
import {
  GENERATION_FAILURE_CAP,
  GENERATION_FAILURE_WINDOW_MS,
} from '@api/collections/credits/services/generation-failure-cap.util';
import {
  runWithStrategyBudgetAttribution,
  type StrategyBudgetReservationAdmission,
} from '@api/collections/credits/services/strategy-budget-attribution.context';
import { runWithWorkflowAccounting } from '@api/collections/workflow-executions/services/workflow-accounting.context';
import { MAX_SERIALIZABLE_CONFLICT_ATTEMPTS } from '@api/collections/workflows/utils/serializable-retry.util';
import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import type { PrismaTransactionClient } from '@api/helpers/utils/transaction/transaction.util';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  ActivitySource,
  CreditReservationStatus,
  CreditTransactionCategory,
  LiveSessionStatus,
  Platform,
} from '@genfeedai/contracts';
import type {
  IBindCreditReservationOutputInput,
  ISettleCreditReservationInput,
} from '@genfeedai/contracts/interfaces/billing';
import { quoteModelBillablePricing } from '@genfeedai/pricing';

const { EXPIRED, RELEASED, RESERVED, SETTLED } = CreditReservationStatus;
const { ADD, DEDUCT } = CreditTransactionCategory;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const LATER = new Date(NOW.getTime() + 3 * HOUR);
const EARLIER = new Date(NOW.getTime() - 60_000);
const OPERATION = '11111111-2222-4333-8444-555555555555';
const OTHER_OPERATION = '99999999-2222-4333-8444-555555555555';

/** A wallet write that lost to another one, as the database driver wraps it. */
const lostWallet = (originalCode: string) => ({
  code: 'P2010',
  meta: { driverAdapterError: { cause: { originalCode } } },
});

describe('CreditReservationService', () => {
  let world: CreditsWorld;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout'] });
    world = createCreditsWorld();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  type ReserveInput = Parameters<CreditsWorld['reservations']['reserve']>[0];
  const reserve = (
    input: Partial<ReserveInput> = {},
    admission?: (tx: PrismaTransactionClient) => Promise<void>,
  ) =>
    world.reservations.reserve(
      {
        actorUserId: MEMBER,
        amount: 20,
        billingAccountId: ACCOUNT,
        description: 'Video',
        idempotencyKey: 'hold-1',
        organizationId: ORG,
        source: ActivitySource.VIDEO_GENERATION,
        workloadId: 'work-1',
        workloadType: 'tool',
        ...input,
      },
      admission,
    );
  const settlement = (
    reservationId: string,
    input: Partial<ISettleCreditReservationInput> = {},
  ): ISettleCreditReservationInput => ({
    actorUserId: MEMBER,
    actualAmount: 15,
    description: 'Video made',
    organizationId: ORG,
    reservationId,
    ...input,
  });
  const settle = (
    reservationId: string,
    input: Partial<ISettleCreditReservationInput> = {},
  ) => world.reservations.settle(settlement(reservationId, input));
  const release = (reservationId: string, reason?: 'expiry') =>
    world.reservations.release({ organizationId: ORG, reason, reservationId });

  const ledger = () => world.rows('creditTransaction');
  const holds = () => world.rows('creditReservation');
  const hold = (id: string) => holds().find((row) => row.id === id);
  /** The wallet as it was before any hold. */
  const untouched = { balance: 100, heldAmount: 0 };
  /** Stores a hold that the wallet already counts. */
  const seedHold = (id: string, columns: Row = {}) => {
    const row = world.seed('creditReservation', {
      actorUserId: MEMBER,
      amount: 5,
      billingAccountId: ACCOUNT,
      expiresAt: LATER,
      id,
      idempotencyKey: id,
      organizationId: ORG,
      status: RESERVED,
      workloadType: 'tool',
      ...columns,
    });
    if (row.status === RESERVED)
      world.wallet.heldAmount =
        Number(world.wallet.heldAmount) + Number(row.amount);
    return row;
  };
  /** Does something else right before the first query of this kind. */
  const rightBefore = (statement: string, act: () => void) => {
    let isDone = false;
    world.world.onQuery = (query) => {
      if (isDone || query !== statement) return;
      isDone = true;
      act();
    };
  };
  /** Makes the first queries of this kind fail. */
  const fail = (statement: string, error: unknown, times = Infinity) => {
    let failures = 0;
    world.world.onQuery = (query) => {
      if (query !== statement || failures >= times) return;
      failures += 1;
      throw error;
    };
  };
  /** Lets every pause between two attempts pass. */
  const withoutPauses = async <T>(work: Promise<T>): Promise<T> => {
    void work.catch(() => undefined);
    await vi.runAllTimersAsync();
    return work;
  };

  describe('taking a hold', () => {
    it('keeps the credits for the work, for two hours', async () => {
      const result = await reserve();

      expect(result).toEqual({
        actorUserId: MEMBER,
        amount: 20,
        billingAccountId: ACCOUNT,
        brandId: undefined,
        createdAt: NOW.toISOString(),
        description: 'Video',
        expiresAt: new Date(NOW.getTime() + 2 * HOUR).toISOString(),
        id: result.id,
        idempotencyKey: 'hold-1',
        isDeleted: false,
        metadata: null,
        organizationId: ORG,
        settledAmount: undefined,
        source: ActivitySource.VIDEO_GENERATION,
        status: RESERVED,
        updatedAt: NOW.toISOString(),
        workloadId: 'work-1',
        workloadType: 'tool',
      });
      expect(hold(result.id)).toMatchObject({
        actorUserId: MEMBER,
        amount: 20,
        billingAccountId: ACCOUNT,
        organizationId: ORG,
        status: RESERVED,
      });
      expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 20 });
      expect(world.transactions).toMatchObject([
        { isolationLevel: 'Serializable' },
      ]);
    });

    it('keeps the brand, the expiry and the details it is given', async () => {
      const result = await reserve({
        brandId: BRAND,
        expiresAt: LATER,
        metadata: { assetId: 'asset-1' },
      });

      expect(result).toMatchObject({
        brandId: BRAND,
        expiresAt: LATER.toISOString(),
        metadata: { assetId: 'asset-1' },
      });
    });

    it('is taken once for the same key', async () => {
      const first = await reserve();
      const admission = vi.fn(async () => undefined);

      const second = await reserve({ amount: 30 }, admission);

      expect(second).toEqual(first);
      expect(admission).not.toHaveBeenCalled();
      expect(world.wallet.heldAmount).toBe(20);
    });

    it('is taken again when another organization or a deleted hold has the key', async () => {
      seedHold('deleted', {
        idempotencyKey: 'hold-1',
        isDeleted: true,
        status: RELEASED,
      });

      await reserve();
      await reserve({ organizationId: SISTER_ORG });

      expect(holds()).toHaveLength(3);
      expect(world.wallet.heldAmount).toBe(40);
    });

    it('is taken once when the same request arrives twice at the same time', async () => {
      rightBefore('creditReservation.create', () =>
        world.seed('creditReservation', {
          amount: 20,
          createdAt: NOW,
          expiresAt: LATER,
          id: 'winner',
          idempotencyKey: 'hold-1',
          organizationId: ORG,
          status: RESERVED,
        }),
      );

      expect((await reserve()).id).toBe('winner');

      expect(holds()).toHaveLength(1);
      // What the second request had taken is free again.
      expect(world.wallet).toMatchObject(untouched);
    });

    it.each([
      ['another organization', { organizationId: SISTER_ORG }],
      ['a deleted hold', { isDeleted: true }],
    ])(
      'does not answer with the hold of %s when the key is refused',
      async (_name, columns) => {
        seedHold('other', { idempotencyKey: 'hold-1', ...columns });
        const refused = { code: 'P2002' };
        fail('creditReservation.create', refused);

        await expect(reserve()).rejects.toBe(refused);
      },
    );

    it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
      'refuses an amount of %s',
      async (amount) => {
        await expect(reserve({ amount })).rejects.toThrow(
          'Reservation amount must be positive',
        );
        expect(holds()).toEqual([]);
        expect(world.wallet).toMatchObject(untouched);
      },
    );

    it('refuses more than the wallet has left', async () => {
      await reserve({ amount: 90 });

      await expect(
        reserve({ amount: 11, idempotencyKey: 'hold-2' }),
      ).rejects.toThrow('Insufficient organization credits');

      expect(holds()).toHaveLength(1);
      expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 90 });
    });

    it('holds nothing when the caller’s own check refuses', async () => {
      await expect(
        reserve({}, async () => {
          throw new Error('monthly budget used up');
        }),
      ).rejects.toThrow('monthly budget used up');

      expect(holds()).toEqual([]);
      expect(world.wallet).toMatchObject(untouched);
    });

    it('takes back what the caller’s check wrote when the wallet cannot pay', async () => {
      const claim = async (tx: PrismaTransactionClient) => {
        await tx.brand.updateMany({
          data: { label: 'claimed' },
          where: { id: BRAND, organizationId: ORG },
        });
      };

      await expect(reserve({ amount: 101 }, claim)).rejects.toThrow(
        'Insufficient organization credits',
      );
      expect(world.rows('brand')[0].label).toBeUndefined();

      await reserve({}, claim);
      expect(world.rows('brand')[0].label).toBe('claimed');
    });
  });

  describe('after many refunded failures', () => {
    const seedFailures = (count: number, columns: Row = {}) => {
      for (let index = 0; index < count; index += 1)
        world.seed('creditReservation', {
          amount: 1,
          billingAccountId: ACCOUNT,
          idempotencyKey: `failure-${holds().length}`,
          organizationId: ORG,
          status: index % 2 ? RELEASED : EXPIRED,
          workloadType: 'media-generation',
          ...columns,
        });
    };

    it.each(['generation', 'media-generation', 'media-generation-group'])(
      'a new %s hold waits',
      async (workloadType) => {
        seedFailures(GENERATION_FAILURE_CAP);

        await expect(reserve({ workloadType })).rejects.toMatchObject({
          response: { code: 'generation_paused_after_failures' },
          status: 429,
        });
        expect(world.wallet).toMatchObject(untouched);
      },
    );

    it('work that is not a paid generation goes on', async () => {
      seedFailures(GENERATION_FAILURE_CAP);

      await reserve({ workloadType: 'text-generation' });

      expect(world.wallet.heldAmount).toBe(20);
    });

    it.each([
      ['of another organization', { organizationId: SISTER_ORG }],
      [
        'from more than an hour ago',
        {
          updatedAt: new Date(NOW.getTime() - GENERATION_FAILURE_WINDOW_MS - 1),
        },
      ],
      ['that is an emptied request hold', { amount: 0 }],
      ['that was deleted', { isDeleted: true }],
      ['that was charged', { status: SETTLED }],
      ['of other work', { workloadType: 'tool' }],
    ])('a hold %s does not count', async (_name, columns) => {
      seedFailures(GENERATION_FAILURE_CAP - 1);
      seedFailures(1, columns);

      await reserve({ workloadType: 'media-generation' });

      expect(world.wallet.heldAmount).toBe(20);
    });
  });

  describe('for a strategy with its own budget', () => {
    const scope = {
      brandId: BRAND,
      format: 'video',
      organizationId: ORG,
      platform: Platform.TWITTER,
      strategyId: 'strategy-1',
      version: 1,
    } as const;
    const forged = { strategyBudgetAttribution: { forged: true } };
    const asStrategy = <T>(
      work: () => Promise<T>,
      admission?: StrategyBudgetReservationAdmission,
    ) => runWithStrategyBudgetAttribution(world.prisma, scope, work, admission);

    beforeEach(() => {
      world.seed('agentStrategy', {
        brandId: BRAND,
        id: 'strategy-1',
        isActive: true,
        organizationId: ORG,
        platforms: [Platform.TWITTER],
      });
    });

    it('holds nothing when the budget refuses', async () => {
      await expect(
        asStrategy(
          () => reserve({ brandId: BRAND }),
          async (_tx, input) => {
            throw new Error(`no budget for ${input.amount}`);
          },
        ),
      ).rejects.toThrow('no budget for 20');

      expect(holds()).toEqual([]);
      expect(world.wallet).toMatchObject(untouched);
    });

    it('names the strategy on the hold and ignores what the request claims', async () => {
      const result = await asStrategy(() =>
        reserve({
          brandId: BRAND,
          metadata: { assetId: 'asset-1', ...forged },
        }),
      );

      expect(result.metadata).toEqual({
        assetId: 'asset-1',
        strategyBudgetAttribution: scope,
      });
    });

    it('names no strategy outside its run', async () => {
      const result = await reserve({ metadata: forged });

      expect(result.metadata).toBeNull();
    });
  });

  describe('for a workflow run', () => {
    const run = (organizationId: string) =>
      ({
        organizationId,
        workflowExecutionId: 'run-1',
        workflowNodeId: 'node-1',
        workflowOperationId: 'operation-1',
      }) as const;
    const seedRun = (columns: Row = {}) => {
      world.seed('workflow', { brandId: BRAND, id: 'workflow-1' });
      world.seed('workflowExecution', {
        id: 'run-1',
        organizationId: ORG,
        workflowId: 'workflow-1',
        ...columns,
      });
    };

    it('names the step that asked for the credits', async () => {
      seedRun();

      const { id } = await runWithWorkflowAccounting(run(ORG), () => reserve());

      expect(hold(id)).toMatchObject({
        workflowExecutionId: 'run-1',
        workflowNodeId: 'node-1',
        workflowOperationId: 'operation-1',
      });
    });

    it('names no run of another organization', async () => {
      seedRun({ organizationId: SISTER_ORG });

      const { id } = await runWithWorkflowAccounting(run(ORG), () => reserve());

      expect(hold(id)?.workflowExecutionId).toBeUndefined();
    });

    it('takes the run and the brand of its workflow when it pays for the whole run', async () => {
      seedRun();

      const { id } = await runWithWorkflowAccounting(run(ORG), () =>
        reserve({ workflowExecutionId: 'run-1' }),
      );

      expect(hold(id)).toMatchObject({
        brandId: BRAND,
        workflowExecutionId: 'run-1',
      });
      expect(hold(id)?.workflowNodeId).toBeUndefined();
    });

    it('holds nothing for a whole run of another organization', async () => {
      seedRun({ organizationId: SISTER_ORG });

      await expect(reserve({ workflowExecutionId: 'run-1' })).rejects.toThrow(
        'Workflow funding execution is outside the organization',
      );

      expect(holds()).toEqual([]);
      expect(world.wallet).toMatchObject(untouched);
    });

    it.each([
      ['the run that charges', undefined, 'run-1', 'node-1', 'operation-1'],
      ['the run of the hold', 'run-0', 'run-0', 'node-0', 'operation-0'],
    ])(
      'is charged under %s',
      async (_name, held, execution, node, operation) => {
        seedRun();
        seedHold('hold-1', {
          amount: 20,
          ...(held
            ? {
                workflowExecutionId: held,
                workflowNodeId: 'node-0',
                workflowOperationId: 'operation-0',
              }
            : {}),
        });

        await runWithWorkflowAccounting(run(ORG), () => settle('hold-1'));

        expect(ledger()).toMatchObject([
          {
            workflowExecutionId: execution,
            workflowNodeId: node,
            workflowOperationId: operation,
          },
        ]);
      },
    );
  });

  describe('when other work writes the same wallet', () => {
    it.each(['40001', '40P01'])(
      'tries again after SQLSTATE %s',
      async (code) => {
        fail('creditReservation.create', lostWallet(code), 1);

        await withoutPauses(reserve());

        expect(holds()).toHaveLength(1);
        expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 20 });
        expect(world.problems).toHaveLength(1);
        expect(world.errors).toEqual([]);
      },
    );

    it('takes the hold once after losing seven times', async () => {
      fail('creditReservation.create', lostWallet('40001'), 7);

      await withoutPauses(reserve());

      expect(holds()).toHaveLength(1);
      expect(world.wallet.heldAmount).toBe(20);
    });

    it('gives up in the end, holds nothing and reports one error', async () => {
      const lost = lostWallet('40001');
      fail('creditReservation.create', lost);

      await expect(withoutPauses(reserve())).rejects.toBe(lost);

      expect(world.transactions).toHaveLength(
        MAX_SERIALIZABLE_CONFLICT_ATTEMPTS,
      );
      expect(world.problems).toHaveLength(MAX_SERIALIZABLE_CONFLICT_ATTEMPTS);
      expect(world.errors).toHaveLength(1);
      expect(holds()).toEqual([]);
      expect(world.wallet).toMatchObject(untouched);
    });

    it('does not try again after another database error', async () => {
      const broken = { code: 'P2010', meta: { code: '23514' } };
      fail('creditReservation.create', broken, 1);

      await expect(withoutPauses(reserve())).rejects.toBe(broken);

      expect(holds()).toEqual([]);
      expect(world.wallet).toMatchObject(untouched);
    });

    it('waits for a free connection', async () => {
      const { id } = await reserve();
      let refusals = 2;
      world.world.onTransaction = () => {
        if (refusals === 0) return;
        refusals -= 1;
        throw Object.assign(
          new Error('Unable to start a transaction in the given time.'),
          { code: 'P2028' },
        );
      };

      await withoutPauses(settle(id));

      expect(ledger()).toHaveLength(1);
      expect(world.wallet).toMatchObject({ balance: 85, heldAmount: 0 });
    });
  });

  describe('charging a hold', () => {
    it('takes what the work cost and frees the rest', async () => {
      const { id } = await reserve();

      const snapshot = await settle(id, {
        metadata: { model: 'video-model' },
        settlementIdempotencyKey: 'work-1:settled',
        source: ActivitySource.VIDEO_GENERATION,
      });

      expect(snapshot).toMatchObject({ available: 85, held: 0, settled: 85 });
      expect(world.wallet).toMatchObject({ balance: 85, heldAmount: 0 });
      expect(hold(id)).toMatchObject({ settledAmount: 15, status: SETTLED });
      expect(ledger()).toMatchObject([
        {
          actorUserId: MEMBER,
          amount: 15,
          balanceAfter: 85,
          billingAccountId: ACCOUNT,
          category: DEDUCT,
          description: 'Video made',
          idempotencyKey: 'work-1:settled',
          metadata: { balanceBefore: 100, model: 'video-model' },
          organizationId: ORG,
          referenceId: id,
          referenceType: 'credit_reservation',
          reservationId: id,
          source: ActivitySource.VIDEO_GENERATION,
        },
      ]);
      expect(world.transactions).toMatchObject([
        { isolationLevel: 'Serializable' },
        { isolationLevel: 'Serializable' },
      ]);
    });

    it('frees all of it when the work cost nothing', async () => {
      const { id } = await reserve();

      await settle(id, { actualAmount: 0 });

      expect(world.wallet).toMatchObject(untouched);
      expect(hold(id)).toMatchObject({ settledAmount: 0, status: SETTLED });
    });

    it('notes how much of the charge was earned credits', async () => {
      world.wallet.earnedBalance = 90;
      const { id } = await reserve();

      await settle(id);

      expect(ledger()[0].metadata).toMatchObject({ earnedAmount: 5 });
    });

    it.each([
      ['the hold', BRAND, 'brand-2', BRAND],
      ['the charge when the hold has none', undefined, 'brand-2', 'brand-2'],
    ])('files it under the brand of %s', async (_name, held, given, stored) => {
      const { id } = await reserve({ brandId: held });

      await settle(id, { brandId: given });

      expect(ledger()).toMatchObject([{ brandId: stored }]);
    });

    it('finds the hold by its key', async () => {
      seedHold('other');
      await reserve();

      await settle('', { idempotencyKey: 'hold-1', reservationId: undefined });

      expect(world.wallet).toMatchObject({ balance: 85, heldAmount: 5 });
    });

    it('charges nothing when the caller’s own check refuses', async () => {
      const { id } = await reserve();

      await expect(
        world.reservations.settle(settlement(id), async (tx) => {
          await tx.brand.updateMany({
            data: { label: 'stopped' },
            where: { id: BRAND, organizationId: ORG },
          });
          throw new Error('stopped');
        }),
      ).rejects.toThrow('stopped');

      expect(world.rows('brand')[0].label).toBeUndefined();
      expect(ledger()).toEqual([]);
      expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 20 });
    });

    it.each([
      [20.5, 'SETTLEMENT_EXCEEDS_RESERVATION'],
      [-1, 'BUSINESS_LOGIC_ERROR'],
      [Number.NaN, 'BUSINESS_LOGIC_ERROR'],
      [Number.POSITIVE_INFINITY, 'BUSINESS_LOGIC_ERROR'],
    ])(
      'refuses to charge %s for a hold of 20',
      async (actualAmount, errorCode) => {
        const { id } = await reserve();

        await expect(settle(id, { actualAmount })).rejects.toMatchObject({
          errorCode,
        });

        expect(hold(id)?.status).toBe(RESERVED);
        expect(ledger()).toEqual([]);
        expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 20 });
      },
    );

    it('charges once when it is asked twice', async () => {
      const { id } = await reserve();
      await settle(id);

      expect(await settle(id)).toMatchObject({ held: 0, settled: 85 });
      await expect(settle(id, { actualAmount: 10 })).rejects.toMatchObject({
        errorCode: 'SETTLEMENT_AMOUNT_MISMATCH',
      });

      expect(ledger()).toHaveLength(1);
      expect(world.wallet).toMatchObject({ balance: 85, heldAmount: 0 });
    });

    it('charges nothing for work that another hold already paid', async () => {
      const paid = { settlementIdempotencyKey: 'work-1:settled' };
      const first = await reserve();
      const second = await reserve({ idempotencyKey: 'hold-2' });
      await settle(first.id, paid);

      await expect(settle(second.id, paid)).rejects.toMatchObject({
        code: 'P2002',
      });

      expect(hold(second.id)?.status).toBe(RESERVED);
      expect(world.wallet).toMatchObject({ balance: 85, heldAmount: 20 });
    });

    it.each([RELEASED, EXPIRED])(
      'refuses a hold that is %s',
      async (status) => {
        seedHold('ended', { amount: 20, status });

        await expect(settle('ended')).rejects.toMatchObject({
          errorCode: 'RESERVATION_NOT_SETTLEABLE',
        });

        expect(ledger()).toEqual([]);
        expect(world.wallet).toMatchObject(untouched);
      },
    );

    it.each([
      ['another organization', { organizationId: SISTER_ORG }],
      ['nobody, as it was deleted', { isDeleted: true }],
    ])('does not find a hold of %s', async (_name, columns) => {
      seedHold('other', { amount: 20, ...columns });

      for (const work of [settle('other'), release('other')])
        await expect(work).rejects.toThrow('Credit reservation not found');

      expect(hold('other')?.status).toBe(RESERVED);
      expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 20 });
    });

    it('needs to know which hold', async () => {
      await reserve();

      await expect(settle('')).rejects.toThrow(
        'Reservation identity is required',
      );
    });

    it.each([
      ['the same charge', { settledAmount: 15, status: SETTLED }, true],
      ['another charge', { settledAmount: 9, status: SETTLED }, false],
      ['a release', { status: RELEASED }, false],
    ])(
      'takes no credits when %s came first',
      async (_name, columns, isReplay) => {
        const { id } = await reserve();
        rightBefore('creditReservation.updateMany', () => {
          Object.assign(hold(id) as Row, columns);
        });

        const [result] = await Promise.allSettled([settle(id)]);

        expect(result).toMatchObject(
          isReplay
            ? { status: 'fulfilled', value: { settled: 100 } }
            : { reason: { errorCode: 'RESERVATION_NOT_SETTLEABLE' } },
        );
        expect(ledger()).toEqual([]);
        expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 20 });
      },
    );

    it('still works after the organization left the shared wallet', async () => {
      const charged = await reserve();
      const released = await reserve({ idempotencyKey: 'hold-2' });
      world.wallet.organizationId = SISTER_ORG;
      Object.assign(world.rows('organization')[0], { billingAccountId: null });
      Object.assign(world.rows('billingAccountOrganization')[0], {
        isDeleted: true,
      });

      await settle(charged.id);
      await release(released.id);

      expect(await settle(charged.id)).toMatchObject({ settled: 85 });
      expect(await release(released.id)).toMatchObject({ settled: 85 });
      expect(world.wallet).toMatchObject({ balance: 85, heldAmount: 0 });
    });
  });

  describe('when the caller decided on the results it read', () => {
    const read = { completedArtifacts: ['image-1'], nested: { a: 1, b: 2 } };
    const end = {
      release: (id: string) =>
        world.reservations.release({
          expectedReservationMetadata: read,
          organizationId: ORG,
          reservationId: id,
        }),
      settle: (id: string) => settle(id, { expectedReservationMetadata: read }),
    };

    it.each([
      ['settle', { balance: 85, heldAmount: 0 }],
      ['release', untouched],
    ] as const)('can %s while they are the same', async (action, wallet) => {
      const { id } = await reserve({
        metadata: { nested: { b: 2, a: 1 }, completedArtifacts: ['image-1'] },
      });

      await end[action](id);

      expect(world.wallet).toMatchObject(wallet);
    });

    it.each(['settle', 'release'] as const)(
      'cannot %s once another result came in',
      async (action) => {
        const { id } = await reserve({
          metadata: { ...read, completedArtifacts: ['image-1', 'image-2'] },
        });

        await expect(end[action](id)).rejects.toMatchObject({
          errorCode: 'RESERVATION_EVIDENCE_CHANGED',
        });

        expect(hold(id)?.status).toBe(RESERVED);
        expect(ledger()).toEqual([]);
        expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 20 });
      },
    );
  });

  describe('charging work that finished after its hold ended', () => {
    const recover = (input: Partial<ISettleCreditReservationInput> = {}) =>
      world.prisma.$transaction((tx) =>
        world.reservations.settleInTransaction(
          settlement('ended', input),
          tx,
          true,
        ),
      );

    it.each([RELEASED, EXPIRED])(
      'takes the credits of a hold that is %s',
      async (status) => {
        seedHold('ended', { amount: 20, status });
        seedHold('running');

        await recover();

        expect(hold('ended')).toMatchObject({
          settledAmount: 15,
          status: SETTLED,
        });
        expect(ledger()).toMatchObject([{ amount: 15, balanceAfter: 85 }]);
        expect(world.wallet).toMatchObject({ balance: 85, heldAmount: 5 });
      },
    );

    it('may take the wallet below zero', async () => {
      seedHold('ended', { amount: 20, status: RELEASED });
      world.wallet.balance = 5;

      await recover();

      expect(world.wallet.balance).toBe(-10);
    });

    it.each([
      [
        'this hold',
        { referenceId: 'ended', referenceType: 'credit_reservation' },
      ],
      ['this work', { idempotencyKey: 'work-1:settled' }],
    ])('takes nothing when %s was already charged', async (_name, columns) => {
      seedHold('ended', { amount: 20, status: RELEASED });
      world.record(DEDUCT, 15, columns);

      await recover({ settlementIdempotencyKey: 'work-1:settled' });

      expect(ledger()).toHaveLength(1);
      expect(hold('ended')?.status).toBe(SETTLED);
      expect(world.wallet.balance).toBe(100);
    });

    it('refuses another amount than was already charged', async () => {
      seedHold('ended', { amount: 20, status: RELEASED });
      world.record(DEDUCT, 9, {
        referenceId: 'ended',
        referenceType: 'credit_reservation',
      });

      await expect(recover()).rejects.toThrow(
        'Existing charge does not match the reservation amount',
      );

      expect(hold('ended')?.status).toBe(RELEASED);
    });

    it.each([
      ['a charge of another organization', { organizationId: SISTER_ORG }],
      ['a deleted charge', { isDeleted: true }],
      ['a charge for another hold', { referenceId: 'hold-2' }],
      ['a charge for something else', { referenceType: 'post' }],
    ])('does not take %s for its own', async (_name, columns) => {
      seedHold('ended', { amount: 20, status: RELEASED });
      const other = world.record(DEDUCT, 15, {
        referenceId: 'ended',
        referenceType: 'credit_reservation',
        ...columns,
      });

      await recover();

      expect(ledger()).toHaveLength(2);
      expect(other.reservationId).toBeUndefined();
      expect(world.wallet.balance).toBe(85);
    });

    it('does not take a grant for a charge', async () => {
      seedHold('ended', { amount: 20, status: RELEASED });
      world.record(ADD, 15, {
        referenceId: 'ended',
        referenceType: 'credit_reservation',
      });

      await recover();

      expect(world.wallet.balance).toBe(85);
    });
  });

  describe('giving a hold back', () => {
    it.each([
      [undefined, RELEASED],
      ['expiry', EXPIRED],
    ] as const)(
      'for the reason %s frees the credits',
      async (reason, status) => {
        const { id } = await reserve();

        expect(await release(id, reason)).toMatchObject({
          available: 100,
          held: 0,
        });

        expect(hold(id)?.status).toBe(status);
        expect(ledger()).toEqual([]);
        expect(world.wallet).toMatchObject(untouched);
      },
    );

    it('frees the credits once', async () => {
      const charged = await reserve();
      const released = await reserve({ idempotencyKey: 'hold-2' });
      await reserve({ idempotencyKey: 'hold-3' });
      await settle(charged.id);
      await release(released.id);

      await release(charged.id);
      await release(released.id, 'expiry');

      expect(hold(charged.id)?.status).toBe(SETTLED);
      expect(hold(released.id)?.status).toBe(RELEASED);
      expect(world.wallet).toMatchObject({ balance: 85, heldAmount: 20 });
    });

    it('frees nothing when a charge came first', async () => {
      const { id } = await reserve();
      rightBefore('creditReservation.updateMany', () => {
        Object.assign(hold(id) as Row, { status: SETTLED });
      });

      await release(id);

      expect(hold(id)?.status).toBe(SETTLED);
      expect(world.wallet.heldAmount).toBe(20);
    });
  });

  describe('finding the hold of some work', () => {
    it('answers with the newest one of the organization', async () => {
      const work = { workloadId: 'work-1', workloadType: 'tool' };
      seedHold('newest', { ...work, createdAt: NOW });
      seedHold('older', { ...work, createdAt: EARLIER });
      const newer = { ...work, createdAt: LATER };
      seedHold('deleted', { ...newer, isDeleted: true });
      seedHold('foreign', { ...newer, organizationId: SISTER_ORG });
      seedHold('other-work', { ...newer, workloadId: 'work-2' });
      seedHold('other-type', { ...newer, workloadType: 'clip' });

      const find = (workloadId: string) =>
        world.reservations.findByWorkload({
          organizationId: ORG,
          workloadId,
          workloadType: 'tool',
        });

      expect((await find('work-1'))?.id).toBe('newest');
      expect(await find('work-3')).toBeNull();
    });

    it('leaves out a source and details it does not know', async () => {
      seedHold('odd', {
        metadata: ['x'],
        source: 'gone',
        workloadId: 'work-1',
      });

      expect(
        await world.reservations.findByWorkload({
          organizationId: ORG,
          workloadId: 'work-1',
          workloadType: 'tool',
        }),
      ).toMatchObject({ metadata: null, source: null });
    });
  });

  describe('the sweep of holds past their time', () => {
    const sweep = () => world.reservations.expireDue(NOW);
    const seedDue = (id: string, columns: Row = {}) =>
      seedHold(id, { expiresAt: EARLIER, ...columns });
    const statuses = () =>
      Object.fromEntries(holds().map((row) => [row.id, row.status]));

    it('gives back what is due, in every organization', async () => {
      seedDue('due');
      seedDue('due-now', { expiresAt: NOW, workloadType: null });
      seedDue('sister', { organizationId: SISTER_ORG });
      seedHold('running');
      seedDue('deleted', { isDeleted: true });
      seedDue('charged', { status: SETTLED });

      expect(await sweep()).toBe(3);

      expect(statuses()).toEqual({
        charged: SETTLED,
        deleted: RESERVED,
        due: EXPIRED,
        'due-now': EXPIRED,
        running: RESERVED,
        sister: EXPIRED,
      });
      expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 10 });
      expect(ledger()).toEqual([]);
    });

    it('reaches every organization when there are many', async () => {
      for (let index = 0; index < 101; index += 1) {
        const organizationId = `org-many-${String(index).padStart(3, '0')}`;
        world.seed('organization', {
          billingAccountId: ACCOUNT,
          id: organizationId,
        });
        seedDue(`due-${index}`, { amount: 0.5, organizationId });
      }

      expect(await sweep()).toBe(101);

      expect(world.wallet.heldAmount).toBe(0);
    });

    it('goes on when the credits of one hold cannot be given back', async () => {
      seedDue('a-broken');
      seedDue('b-fine', { organizationId: SISTER_ORG });
      fail('creditReservation.updateMany', new Error('wallet down'), 1);

      expect(await sweep()).toBe(1);

      expect(statuses()).toEqual({ 'a-broken': RESERVED, 'b-fine': EXPIRED });
      expect(world.errors).toContain('Credit reservation expiry failed');
    });

    it.each([
      'media-generation',
      'media-generation-group',
      'workflow-generation',
    ])('leaves a %s hold to the check of its results', async (workloadType) => {
      seedDue('media', { workloadType });

      expect(await sweep()).toBe(0);

      expect(statuses()).toEqual({ media: RESERVED });
    });

    describe('for a storyboard', () => {
      const seedRun = (state: string, columns: Row = {}, id = OPERATION) =>
        world.seed('contentRun', {
          config: { shotRenderOperations: [{ operationId: id, state }] },
          contract: 'storyboard-run',
          id: 'run-1',
          organizationId: ORG,
          updatedAt: new Date(NOW.getTime() - 3 * DAY),
          ...columns,
        });
      const workloadId = `storyboard-render-run-1-${OPERATION}`;

      it.each(['pending', 'submitted'])(
        'keeps the hold of a %s step',
        async (state) => {
          seedRun(state);
          seedDue('step', { workloadId });

          expect(await sweep()).toBe(0);

          expect(statuses()).toEqual({ step: RESERVED });
        },
      );

      it.each([
        ['stillOperations', 'storyboard-still-'],
        ['assetOperations', 'storyboard-asset-'],
      ])('keeps the hold of a step in %s', async (journal, prefix) => {
        seedRun('pending', {
          config: { [journal]: [{ operationId: OPERATION, state: 'pending' }] },
        });
        seedDue('step', { workloadId: `${prefix}run-1-${OPERATION}` });

        expect(await sweep()).toBe(0);
      });

      it.each<[string, () => void]>([
        ['is finished', () => seedRun('completed')],
        ['is another one', () => seedRun('pending', {}, OTHER_OPERATION)],
        ['has no run', () => undefined],
        ['has a deleted run', () => seedRun('pending', { isDeleted: true })],
        [
          'has a run of another organization',
          () => seedRun('pending', { organizationId: SISTER_ORG }),
        ],
        [
          'has another kind of run',
          () => seedRun('pending', { contract: 'x' }),
        ],
        [
          'was left for more than three days',
          () =>
            seedRun('pending', {
              updatedAt: new Date(NOW.getTime() - 3 * DAY - 1),
            }),
        ],
      ])('gives the hold back when the step %s', async (_name, seed) => {
        seed();
        seedDue('step', { workloadId });

        expect(await sweep()).toBe(1);

        expect(statuses()).toEqual({ step: EXPIRED });
      });

      it('reaches the holds behind a full page of kept ones', async () => {
        seedRun('pending');
        for (let index = 0; index < 100; index += 1)
          seedDue(`kept-${String(index).padStart(3, '0')}`, {
            amount: 0.5,
            workloadId,
          });
        seedDue('first');
        seedDue('last');

        expect(await sweep()).toBe(2);

        expect(statuses()).toMatchObject({ first: EXPIRED, last: EXPIRED });
        expect(world.wallet.heldAmount).toBe(50);
      });
    });

    describe('for an interpolated video', () => {
      const seedVideo = (columns: Row = {}, metadata: Row = {}) => {
        world.seed('metadata', { id: 'metadata-1', ...metadata });
        world.seed('ingredient', {
          id: 'video-1',
          metadataId: 'metadata-1',
          organizationId: ORG,
          status: 'PROCESSING',
          ...columns,
        });
        seedDue('video', {
          amount: 50,
          workloadId: 'video-1',
          workloadType: 'interpolation',
        });
      };

      it('charges all of the hold once the provider took the job', async () => {
        seedVideo({}, { externalId: 'job-1' });

        expect(await sweep()).toBe(1);

        expect(statuses()).toEqual({ video: SETTLED });
        expect(ledger()).toMatchObject([
          {
            actorUserId: MEMBER,
            amount: 50,
            source: ActivitySource.VIDEO_GENERATION,
          },
        ]);
        expect(world.wallet).toMatchObject({ balance: 50, heldAmount: 0 });
      });

      it.each(['FAILED', 'REJECTED'])(
        'gives the hold back when the video is %s without a job',
        async (status) => {
          seedVideo({ status });

          expect(await sweep()).toBe(1);

          expect(statuses()).toEqual({ video: EXPIRED });
          expect(world.wallet).toMatchObject(untouched);
        },
      );

      it.each<[string, Row, Row]>([
        ['the video is still waiting', {}, {}],
        [
          'the job was deleted',
          { status: 'FAILED' },
          { externalId: 'job-1', isDeleted: true },
        ],
        ['the video was deleted', { isDeleted: true, status: 'FAILED' }, {}],
        [
          'the video is of another organization',
          { organizationId: SISTER_ORG, status: 'FAILED' },
          { externalId: 'job-1' },
        ],
      ])(
        'asks a person and looks again in an hour when %s',
        async (_name, columns, metadata) => {
          seedVideo(columns, metadata);
          seedDue('other');
          seedHold('running');

          expect(await sweep()).toBe(1);

          expect(statuses()).toMatchObject({
            other: EXPIRED,
            video: RESERVED,
          });
          expect(hold('running')?.expiresAt).toEqual(LATER);
          expect(hold('video')?.expiresAt).toEqual(
            new Date(NOW.getTime() + HOUR),
          );
          expect(world.problems).toEqual([
            'Interpolation hold requires operator reconciliation',
          ]);
        },
      );
    });

    it('charges a live session in full and closes it', async () => {
      seedDue('live', { amount: 30, workloadType: 'live-session' });
      const seedSession = (id: string, columns: Row = {}) =>
        world.seed('liveSession', {
          id,
          organizationId: ORG,
          reservationId: 'live',
          status: LiveSessionStatus.OPEN,
          ...columns,
        });
      const closed = seedSession('session');
      const others = [
        seedSession('ended', { status: LiveSessionStatus.TERMINATED }),
        seedSession('foreign', { organizationId: SISTER_ORG }),
        seedSession('another', { reservationId: 'live-2' }),
      ];

      expect(await sweep()).toBe(1);

      expect(statuses()).toEqual({ live: SETTLED });
      expect(ledger()).toMatchObject([
        {
          actorUserId: MEMBER,
          amount: 30,
          source: ActivitySource.VIDEO_GENERATION,
        },
      ]);
      expect(closed).toMatchObject({
        settledCredits: 30,
        status: LiveSessionStatus.TERMINATED,
        terminateReason: 'ceiling',
        terminatedAt: NOW,
      });
      for (const session of others)
        expect(session.terminateReason).toBeUndefined();
    });

    describe('for finished work whose charge failed', () => {
      const owed: OwedSettlement = {
        actorUserId: MEMBER,
        actualCredits: 12,
        brandId: BRAND,
        description: 'Managed image',
        settlementIdempotencyKey: 'work-1:settled',
        source: ActivitySource.IMAGE_GENERATION,
      };
      const owe = (
        reservationId: string,
        input: Partial<OwedSettlement> = {},
      ) =>
        world.reservations.recordOwedSettlement(
          { organizationId: ORG, owed: { ...owed, ...input }, reservationId },
          NOW,
        );

      it('charges what the work cost', async () => {
        const { id } = await reserve({ metadata: { purpose: 'image' } });

        expect(await owe(id)).toBe(true);
        expect(hold(id)).toMatchObject({
          expiresAt: NOW,
          metadata: { owedSettlement: owed, purpose: 'image' },
        });
        expect(await sweep()).toBe(1);

        expect(hold(id)).toMatchObject({ settledAmount: 12, status: SETTLED });
        expect(ledger()).toMatchObject([
          {
            actorUserId: MEMBER,
            amount: 12,
            brandId: BRAND,
            description: 'Managed image',
            idempotencyKey: 'work-1:settled',
            source: ActivitySource.IMAGE_GENERATION,
          },
        ]);
        expect(world.wallet).toMatchObject({ balance: 88, heldAmount: 0 });
      });

      it('gives the hold back when a retry was already charged', async () => {
        const { id } = await reserve();
        await owe(id);
        world.record(DEDUCT, 12, { idempotencyKey: 'work-1:settled' });

        expect(await sweep()).toBe(1);

        expect(hold(id)?.status).toBe(EXPIRED);
        expect(ledger()).toHaveLength(1);
        expect(world.wallet).toMatchObject(untouched);
      });

      it('keeps the hold for the next sweep when the charge fails again', async () => {
        const { id } = await reserve();
        await owe(id);
        fail('creditTransaction.create', new Error('wallet down'), 1);

        expect(await sweep()).toBe(0);
        expect(hold(id)?.status).toBe(RESERVED);
        expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 20 });

        expect(await sweep()).toBe(1);
        expect(world.wallet).toMatchObject({ balance: 88, heldAmount: 0 });
      });

      it.each<[string, Row, Partial<OwedSettlement>]>([
        ['a hold that ended', { status: RELEASED }, {}],
        ['a hold of another organization', { organizationId: SISTER_ORG }, {}],
        ['a deleted hold', { isDeleted: true }, {}],
        ['more than was held', {}, { actualCredits: 20.5 }],
        ['nothing', {}, { actualCredits: 0 }],
      ])('is not noted for %s', async (_name, columns, input) => {
        seedHold('hold', { amount: 20, ...columns });

        expect(await owe('hold', input)).toBe(false);

        expect(hold('hold')).toMatchObject({ expiresAt: LATER });
        expect(hold('hold')?.metadata).toBeUndefined();
      });
    });
  });

  describe('splitting a request hold per output', () => {
    const POOL = { amount: 9, workloadType: 'generation' };
    const bind = (input: Partial<IBindCreditReservationOutputInput> = {}) =>
      world.reservations.bindOutput({
        amount: 3,
        expiresAt: LATER,
        metadata: { assetId: 'image-1' },
        organizationId: ORG,
        reservationId: 'pool',
        workloadId: 'image-1',
        ...input,
      });
    const seedPool = (columns: Row = {}) =>
      seedHold('pool', {
        description: 'Images',
        expiresAt: new Date(NOW.getTime() + HOUR),
        source: ActivitySource.IMAGE_GENERATION,
        ...POOL,
        ...columns,
      });
    const seedImage = (columns: Row = {}) =>
      world.seed('ingredient', {
        brandId: 'brand-image',
        id: 'image-1',
        organizationId: ORG,
        ...columns,
      });

    it('moves one share to the output and holds the same total', async () => {
      seedPool({ metadata: { assetId: 'none', margin: 3 } });

      const share = await bind();

      expect(share).toMatchObject({
        actorUserId: MEMBER,
        amount: 3,
        billingAccountId: ACCOUNT,
        description: 'Images',
        expiresAt: LATER.toISOString(),
        idempotencyKey: 'media-generation:image-1',
        metadata: { assetId: 'image-1', margin: 3 },
        organizationId: ORG,
        source: ActivitySource.IMAGE_GENERATION,
        status: RESERVED,
        workloadId: 'image-1',
        workloadType: 'media-generation',
      });
      expect(hold('pool')).toMatchObject({ amount: 6, status: RESERVED });
      expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 9 });
    });

    it('names the workflow step that made the output', async () => {
      seedPool();
      world.seed('workflowExecution', { id: 'run-1', organizationId: ORG });

      const { id } = await runWithWorkflowAccounting(
        {
          organizationId: ORG,
          workflowExecutionId: 'run-1',
          workflowNodeId: 'node-1',
          workflowOperationId: 'operation-1',
        },
        () => bind(),
      );

      expect(hold(id)).toMatchObject({
        workflowExecutionId: 'run-1',
        workflowNodeId: 'node-1',
      });
    });

    it('uses its own key for text', async () => {
      seedPool();

      const share = await bind({
        workloadId: 'run-1:0',
        workloadType: 'text-generation',
      });

      expect(share).toMatchObject({
        idempotencyKey: 'text-generation:run-1:0',
        workloadType: 'text-generation',
      });
    });

    it.each([
      ['the last share', 3, 3],
      ['a rest that is only rounding', 3 + 1e-12, 3 + 1e-12],
      ['a share that is over by rounding', 3 - 1e-7, 3 - 1e-7],
    ])('ends the request hold with %s', async (_name, held, share) => {
      seedPool({ amount: held });

      expect((await bind()).amount).toBe(share);

      expect(hold('pool')).toMatchObject({ amount: 0, status: RELEASED });
      expect(world.wallet.heldAmount).toBe(held);
    });

    it('keeps a rest that is more than rounding', async () => {
      seedPool({ amount: 3 + 1e-5 });

      expect((await bind()).amount).toBe(3);

      expect(hold('pool')).toMatchObject({
        amount: 3 + 1e-5 - 3,
        status: RESERVED,
      });
    });

    it('moves the share once', async () => {
      seedPool();
      const first = await bind();

      expect(await bind()).toEqual(first);

      expect(hold('pool')?.amount).toBe(6);
      expect(holds()).toHaveLength(2);
    });

    it('moves the share once when the output is split off twice at the same time', async () => {
      seedPool();
      rightBefore('creditReservation.create', () =>
        world.seed('creditReservation', {
          amount: 3,
          createdAt: NOW,
          expiresAt: LATER,
          id: 'winner',
          idempotencyKey: 'media-generation:image-1',
          organizationId: ORG,
          status: RESERVED,
        }),
      );

      expect((await bind()).id).toBe('winner');

      expect(hold('pool')?.amount).toBe(9);
      expect(holds()).toHaveLength(2);
    });

    it.each([
      ['another organization', { organizationId: SISTER_ORG }],
      ['a deleted hold', { isDeleted: true }],
    ])('does not take the share of %s for its own', async (_name, columns) => {
      seedPool();
      seedHold('other', {
        idempotencyKey: 'media-generation:image-1',
        ...columns,
      });

      expect((await bind()).id).not.toBe('other');

      const refused = { code: 'P2002' };
      fail('creditReservation.create', refused);
      Object.assign(hold('other') as Row, {
        idempotencyKey: 'media-generation:image-2',
      });
      await expect(bind({ workloadId: 'image-2' })).rejects.toBe(refused);
    });

    it.each<[string, Row, Partial<IBindCreditReservationOutputInput>, string]>([
      [
        'is larger than the rest',
        { amount: 2 },
        {},
        'BIND_EXCEEDS_RESERVATION',
      ],
      ['is nothing', {}, { amount: 0 }, 'BUSINESS_LOGIC_ERROR'],
      ['is no number', {}, { amount: Number.NaN }, 'BUSINESS_LOGIC_ERROR'],
      ['is endless', {}, { amount: Infinity }, 'BUSINESS_LOGIC_ERROR'],
      [
        'comes after the request hold ended',
        { status: RELEASED },
        {},
        'RESERVATION_NOT_SETTLEABLE',
      ],
      [
        'is of another organization',
        { organizationId: SISTER_ORG },
        {},
        'BUSINESS_LOGIC_ERROR',
      ],
    ])('refuses a share that %s', async (_name, columns, input, errorCode) => {
      const pool = { ...seedPool(columns) };

      await expect(bind(input)).rejects.toMatchObject({ errorCode });

      expect(holds()).toEqual([pool]);
    });

    it.each([
      ['was split', { amount: 6 }],
      ['ended', { status: RELEASED }],
    ])(
      'refuses a share when the request hold %s meanwhile',
      async (_name, columns) => {
        seedPool();
        rightBefore('creditReservation.updateMany', () => {
          Object.assign(hold('pool') as Row, columns);
        });

        await expect(bind()).rejects.toMatchObject({
          errorCode: 'RESERVATION_NOT_SETTLEABLE',
        });

        expect(holds()).toHaveLength(1);
      },
    );

    it.each<[string, Row, Partial<IBindCreditReservationOutputInput>, string]>([
      ['its own brand', {}, {}, 'brand-image'],
      [
        'the brand of the request when it is of another organization',
        { organizationId: SISTER_ORG },
        {},
        BRAND,
      ],
      [
        'the brand of the request when it was deleted',
        { isDeleted: true },
        {},
        BRAND,
      ],
      [
        'the brand of the request when it is no media',
        {},
        { workloadType: 'text-generation' },
        BRAND,
      ],
    ])('files the output under %s', async (_name, image, input, brandId) => {
      seedPool({ brandId: BRAND });
      seedImage(image);

      expect((await bind(input)).brandId).toBe(brandId);
    });

    it('names no strategy when the request hold names none', async () => {
      world.seed('agentStrategy', {
        brandId: BRAND,
        id: 'strategy-1',
        isActive: true,
        organizationId: ORG,
        platforms: [Platform.TWITTER],
      });
      seedPool({ brandId: BRAND });

      const share = await runWithStrategyBudgetAttribution(
        world.prisma,
        {
          brandId: BRAND,
          format: 'video',
          organizationId: ORG,
          platform: Platform.TWITTER,
          strategyId: 'strategy-1',
          version: 1,
        },
        () => bind(),
      );

      expect(share.metadata).toEqual({ assetId: 'image-1' });
    });

    it('stays with the strategy that paid for the request', async () => {
      const strategyBudgetAttribution = {
        brandId: BRAND,
        format: 'video',
        organizationId: ORG,
        platform: Platform.TWITTER,
        strategyId: 'strategy-1',
        version: 1,
      };
      seedPool({ brandId: BRAND, metadata: { strategyBudgetAttribution } });
      seedImage();

      const share = await bind({
        metadata: { strategyBudgetAttribution: { forged: true } },
      });

      expect(share).toMatchObject({
        brandId: BRAND,
        metadata: { strategyBudgetAttribution },
      });
    });
  });

  describe('for an image of a provider that quotes each job', () => {
    const seedJob = (task: Row = {}, reserved = 3) => {
      const priced = quoteModelBillablePricing(
        billableProfile({ cost: 3, key: 'crun/image', provider: 'crun' }),
        { modelKey: 'crun/image', outputs: 1, provider: 'crun', requests: 1 },
        1,
        NOW.toISOString(),
      );
      if (priced.status !== 'priced') throw new Error('No price');
      const providerQuote = {
        acquisitionRateVersion: 'rate-1',
        contractVersion: 'v1',
        credentialFingerprint: 'c'.repeat(64),
        credentialId: null,
        credentialSource: 'hosted',
        creditsPerUsd: '1000',
        estimated: false,
        inputHash: 'b'.repeat(64),
        provider: 'crun',
        providerCreditsPerTask: '8',
        quoteHash: 'a'.repeat(64),
      };
      const quote = { ...priced.snapshot, providerQuote };
      world.seed('ingredient', {
        id: 'image-1',
        organizationId: ORG,
        s3Key: 'images/1.png',
      });
      world.seed('crunGenerationTask', {
        contractVersion: 'v1',
        credentialFingerprint: providerQuote.credentialFingerprint,
        credentialId: null,
        credentialSource: 'hosted',
        fundingBinding: { kind: 'reservation' },
        ingredientId: 'image-1',
        inputHash: providerQuote.inputHash,
        mediaPersistedAt: NOW,
        modelKey: quote.modelKey,
        organizationId: ORG,
        outputIndex: 0,
        providerTaskId: 'job-1',
        quoteSnapshot: quote,
        recoveryCode: null,
        reservationId: 'image',
        state: 'provider-success',
        terminalReceipt: { credits: '8', status: 'success' },
        userId: MEMBER,
        vendorCostRecordedAt: NOW,
        ...task,
      });
      seedHold('image', {
        amount: reserved,
        metadata: { modelQuote: quote },
        workloadId: 'image-1',
        workloadType: 'media-generation',
      });
    };
    const failed = {
      mediaPersistedAt: null,
      state: 'provider-failed',
      terminalReceipt: { credits: '0', status: 'failed' },
    };

    it('charges the quoted amount once the job is proven', async () => {
      seedJob();

      await settle('image', { actualAmount: 3 });

      expect(hold('image')?.status).toBe(SETTLED);
      expect(world.wallet).toMatchObject({ balance: 97, heldAmount: 0 });
    });

    it.each<[string, Row]>([
      ['of another hold', { reservationId: 'other' }],
      ['of another organization', { organizationId: SISTER_ORG }],
      ['that was deleted', { isDeleted: true }],
    ])('does not look at a job %s', async (_name, columns) => {
      const other = { state: 'pending', ...columns };
      seedJob();
      world.seed('crunGenerationTask', {
        ingredientId: 'image-1',
        organizationId: ORG,
        reservationId: 'image',
        ...other,
      });

      await settle('image', { actualAmount: 3 });
      expect(hold('image')?.status).toBe(SETTLED);

      Object.assign(hold('image') as Row, { status: RESERVED });
      Object.assign(world.rows('crunGenerationTask')[0], failed);
      world.wallet.heldAmount = 3;
      await release('image');
      expect(hold('image')?.status).toBe(RELEASED);
    });

    it('refuses another amount than was quoted', async () => {
      seedJob();

      await expect(settle('image', { actualAmount: 2 })).rejects.toMatchObject({
        errorCode: 'SETTLEMENT_AMOUNT_MISMATCH',
      });

      expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 3 });
    });

    it.each<[string, Row]>([
      ['is still running', { state: 'pending' }],
      ['may not have started', { providerTaskId: null, state: 'submitting' }],
      ['failed', failed],
      [
        'cost another amount',
        { terminalReceipt: { credits: '9', status: 'success' } },
      ],
      ['is of another person', { userId: 'user-2' }],
      ['has two answers', { recoveryCode: 'CRUN_TERMINAL_RECEIPT_CONFLICT' }],
      ['is of another hold', { reservationId: 'other' }],
      ['is of another organization', { organizationId: SISTER_ORG }],
      ['was deleted', { isDeleted: true }],
    ])('charges nothing when the job %s', async (_name, task) => {
      seedJob(task);

      await expect(settle('image', { actualAmount: 3 })).rejects.toMatchObject({
        errorCode: 'CRUN_SETTLEMENT_NOT_READY',
      });

      expect(hold('image')?.status).toBe(RESERVED);
      expect(ledger()).toEqual([]);
      expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 3 });
    });

    it.each<[string, Row]>([
      ['of another organization', { organizationId: SISTER_ORG }],
      ['that was deleted', { isDeleted: true }],
      ['without a file', { s3Key: null }],
    ])('charges nothing for an image %s', async (_name, image) => {
      seedJob();
      Object.assign(world.rows('ingredient')[0], image);

      await expect(settle('image', { actualAmount: 3 })).rejects.toMatchObject({
        errorCode: 'CRUN_SETTLEMENT_NOT_READY',
      });
    });

    it('gives the credits back once the job is known to have failed', async () => {
      seedJob(failed);

      await release('image');

      expect(hold('image')?.status).toBe(RELEASED);
      expect(world.wallet).toMatchObject(untouched);
    });

    it.each<[string, Row]>([
      ['made the image', {}],
      ['is still running', { state: 'pending' }],
      [
        'failed for another organization',
        { ...failed, organizationId: SISTER_ORG },
      ],
      ['failed and was deleted', { ...failed, isDeleted: true }],
    ])('keeps the credits while the job %s', async (_name, task) => {
      seedJob(task);

      expect(await release('image')).toMatchObject({ held: 3 });

      expect(hold('image')?.status).toBe(RESERVED);
      expect(world.wallet.heldAmount).toBe(3);
    });
  });
});
