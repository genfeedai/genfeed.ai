import { AGENT_LLM_ROUND_WORKLOAD_TYPE } from '@api/collections/credits/services/credit-transaction-options';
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
  BusinessLogicException,
  CreditGrantBillingAccountMismatchException,
  CreditResetSupersededException,
} from '@api/exceptions/business-logic.exception';
import type { PrismaTransactionClient } from '@api/helpers/utils/transaction/transaction.util';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  ActivitySource,
  CreditReservationStatus,
  CreditTransactionCategory,
  SubscriptionPlan,
} from '@genfeedai/contracts';
import type {
  IAddCreditsOptions,
  IDeductCreditsOptions,
  IReserveCreditsInput,
  IResetCreditsOptions,
} from '@genfeedai/contracts/interfaces/billing';
import { getOrganizationRoomName } from '@libs/websockets/room-name.util';

const { ADD, BYOK_USAGE, DEDUCT, REFUND, RESET } = CreditTransactionCategory;
const NEXT_YEAR = new Date('2027-01-01T00:00:00.000Z');
const LAST_MONTH = new Date('2026-09-20T00:00:00.000Z');
const CONFLICT = { code: 'P2034' };

describe('CreditsUtilsService', () => {
  let world: CreditsWorld;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    world = createCreditsWorld();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const deduct = (
    amount: number,
    options?: IDeductCreditsOptions,
    organizationId = ORG,
  ) =>
    world.service.deductCreditsFromOrganization(
      organizationId,
      MEMBER,
      amount,
      'Image',
      ActivitySource.IMAGE_GENERATION,
      options,
    );
  const add = (
    amount: number,
    options?: IAddCreditsOptions,
    organizationId = ORG,
  ) =>
    world.service.addOrganizationCreditsWithExpiration(
      organizationId,
      amount,
      ActivitySource.PAY_AS_YOU_GO,
      'Top-up',
      NEXT_YEAR,
      options,
    );
  const refund = (
    amount: number,
    options?: IAddCreditsOptions,
    organizationId = ORG,
  ) =>
    world.service.refundOrganizationCredits(
      organizationId,
      amount,
      'refund',
      'Failed image',
      NEXT_YEAR,
      options,
    );
  const reset = (
    amount: number,
    options?: IResetCreditsOptions,
    organizationId = ORG,
  ) =>
    world.service.resetOrganizationCredits(
      organizationId,
      amount,
      SubscriptionPlan.MONTHLY,
      'Renewal',
      options,
    );
  const hold = (amount: number, input: Partial<IReserveCreditsInput> = {}) =>
    world.service.reserveCredits({
      actorUserId: MEMBER,
      amount,
      description: 'Video',
      idempotencyKey: 'hold-1',
      organizationId: ORG,
      source: ActivitySource.VIDEO_GENERATION,
      workloadId: 'video-1',
      workloadType: 'tool',
      ...input,
    });
  const settle = (reservationId: string, actualAmount: number) => ({
    actorUserId: MEMBER,
    actualAmount,
    description: 'Video',
    organizationId: ORG,
    reservationId,
  });
  const available = (organizationId = ORG) =>
    world.service.getOrganizationCreditsBalance(organizationId);

  const ledger = () => world.rows('creditTransaction');
  /** The balances the open tabs of an organization were told. */
  const published = (organizationId = ORG) =>
    world.events
      .filter(
        ({ path, room }) =>
          path === `/credits/${organizationId}` &&
          room === getOrganizationRoomName(organizationId),
      )
      .map(({ data }) => (data as Row).balance);
  const failWhen = (statement: string, error: unknown, times = 1) => {
    let left = times;
    world.world.onQuery = (name) => {
      if (name !== statement || left === 0) return;
      left -= 1;
      throw error;
    };
  };
  const expectNothingHappened = () => {
    expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 0 });
    expect(ledger()).toEqual([]);
    expect(world.rows('activity')).toEqual([]);
    expect(world.events).toEqual([]);
    expect(world.cachedAccess).toContain(ORG);
  };

  describe('any change of the balance', () => {
    const CHANGES: ReadonlyArray<[string, () => Promise<void>]> = [
      ['credits.deduct', () => deduct(5)],
      ['credits.add', () => add(5)],
      ['credits.refund', () => refund(5)],
      ['credits.reset', () => reset(5)],
    ];

    it.each(CHANGES)(
      '%s runs in one serializable transaction',
      async (_operation, run) => {
        await run();

        expect(world.transactions).toMatchObject([
          { isolationLevel: 'Serializable' },
        ]);
      },
    );

    it.each(CHANGES)(
      '%s changes nothing when its ledger row cannot be written, and is reported by name',
      async (operation, run) => {
        const failure = Object.assign(new Error('Foreign key failed'), {
          code: 'P2003',
        });
        failWhen('creditTransaction.create', failure);

        await expect(run()).rejects.toBe(failure);

        expectNothingHappened();
        expect(world.transactions).toHaveLength(1);
        expect(world.problems).toContain(
          `Transaction aborted: ${operation} (foreign_key)`,
        );
      },
    );

    it.each(CHANGES)(
      '%s is refused for an organization that was deleted',
      async (_operation, run) => {
        Object.assign(world.rows('organization')[0], { isDeleted: true });

        const change = run();
        await expect(change).rejects.toThrow('Organization not found');
        await expect(change).rejects.toBeInstanceOf(BusinessLogicException);

        expect(world.transactions).toEqual([]);
        expectNothingHappened();
      },
    );

    it.each(CHANGES)(
      '%s is tried again after a conflict and told once',
      async (_operation, run) => {
        failWhen('creditTransaction.create', CONFLICT);

        await run();

        expect(ledger()).toHaveLength(1);
        expect(published()).toEqual([world.wallet.balance]);
      },
    );
  });

  describe('a deduction', () => {
    it('leaves the wallet, is written down, and is told to the open tabs', async () => {
      await deduct(40, { brandId: BRAND, metadata: { model: 'flux' } });

      expect(world.wallet).toMatchObject({ balance: 60, version: 1 });
      expect(ledger()).toMatchObject([
        {
          actorUserId: MEMBER,
          amount: 40,
          balanceAfter: 60,
          billingAccountId: ACCOUNT,
          brandId: BRAND,
          category: DEDUCT,
          description: 'Image',
          metadata: { balanceBefore: 100, model: 'flux' },
          organizationId: ORG,
          source: ActivitySource.IMAGE_GENERATION,
        },
      ]);
      expect(world.rows('activity')).toMatchObject([
        { brandId: BRAND, organizationId: ORG, userId: MEMBER },
      ]);
      expect(published()).toEqual([60]);
      expect([...world.cachedAccess]).toEqual([SISTER_ORG]);
    });

    it('names no brand when the organization itself spends', async () => {
      await deduct(40, { brandId: null });

      expect(ledger()[0].brandId).toBeUndefined();
    });

    it('is refused when the wallet cannot pay it', async () => {
      await expect(deduct(101)).rejects.toThrow(
        'Insufficient organization credits. Available: 100, Required: 101',
      );

      expectNothingHappened();
    });

    it('cannot use credits that a running generation holds', async () => {
      await hold(64);

      await expect(deduct(40)).rejects.toThrow('Available: 36, Required: 40');
      await deduct(36);

      expect(world.wallet).toMatchObject({ balance: 64, heldAmount: 64 });
    });

    it('may go below zero up to the overdraft it was given', async () => {
      await expect(deduct(121, { maxOverdraftCredits: 20 })).rejects.toThrow(
        'Max overdraft: 20',
      );
      await deduct(120, { maxOverdraftCredits: 20 });

      expect(world.wallet.balance).toBe(-20);
    });

    it('uses earned credits last and writes down how many it used', async () => {
      world.wallet.earnedBalance = 30;

      await deduct(70);
      await deduct(10);

      expect(world.wallet).toMatchObject({
        balance: 20,
        earnedBalance: 20,
        earnedSpent: 10,
      });
      expect(ledger().map(({ metadata }) => metadata)).toEqual([
        { balanceBefore: 100, category: DEDUCT },
        { balanceBefore: 30, category: DEDUCT, earnedAmount: 10 },
      ]);
    });

    it('is taken once for the same reference', async () => {
      const job = { referenceId: 'job-1', referenceType: 'voice-clone' };

      await deduct(40, job);
      await deduct(40, job);
      await deduct(10, { ...job, referenceType: 'voice-preview' });
      await deduct(5, { ...job, referenceId: 'job-2' });
      await deduct(10, job, SISTER_ORG);

      expect(ledger().map(({ amount }) => amount)).toEqual([40, 10, 5, 10]);
      expect(world.wallet.balance).toBe(35);
    });

    // #4310: the first attempt can stop between the charge and the cache, so
    // a repeat clears the cache again but never repeats the event.
    it('is taken once for the same key, also from another organization', async () => {
      const once = { idempotencyKey: 'reversal-1' };
      await deduct(40, once);
      world.cachedAccess.add(ORG);

      await deduct(40, once);
      await deduct(40, once, SISTER_ORG);

      expect(ledger()).toHaveLength(1);
      expect(world.wallet.balance).toBe(60);
      expect(world.events).toHaveLength(1);
      expect([...world.cachedAccess]).toEqual([]);
    });

    it('stays taken when the tabs cannot be told, and a repeat does not take it again', async () => {
      const once = { idempotencyKey: 'charge-1' };
      world.world.onPublish = () => {
        throw new Error('redis down');
      };

      await expect(deduct(40, once)).rejects.toThrow('redis down');
      await deduct(40, once);

      expect(world.wallet.balance).toBe(60);
    });
  });

  describe('a charge for a hold that already ended', () => {
    const late = (reservationId: string, amount = 40, actor = MEMBER) =>
      world.service.deductCreditsFromOrganization(
        ORG,
        actor,
        amount,
        'Late video',
        ActivitySource.VIDEO_GENERATION,
        { referenceId: reservationId, referenceType: 'credit_reservation' },
      );

    it('is taken from the wallet that held the credits', async () => {
      const { id } = await hold(40);
      await world.service.releaseReservation({
        organizationId: ORG,
        reservationId: id,
      });
      world.seed('billingAccount', { id: 'account-2' });
      const moved = world.seed('creditBalance', {
        balance: 500,
        billingAccountId: 'account-2',
      });
      const [organization] = world.rows('organization');
      Object.assign(organization, { billingAccountId: 'account-2' });
      const [link] = world.rows('billingAccountOrganization');
      Object.assign(link, { billingAccountId: 'account-2' });
      // The first wallet stays with its billing account, not this organization.
      world.wallet.organizationId = null;

      await late(id);

      expect(moved.balance).toBe(500);
      expect(world.wallet.balance).toBe(60);
      expect(ledger()).toMatchObject([
        {
          amount: 40,
          balanceAfter: 60,
          billingAccountId: ACCOUNT,
          metadata: { balanceBefore: 100 },
        },
      ]);
    });

    it('is not taken when the hold was settled', async () => {
      const { id } = await hold(40);
      await world.service.settleReservation(settle(id, 40));
      // The settlement row is gone, as for a charge written before references.
      Object.assign(ledger()[0], { referenceId: null });

      await late(id);

      expect(world.wallet.balance).toBe(60);
      expect(ledger()).toHaveLength(1);
    });

    it.each<[string, (id: string) => Promise<void>]>([
      ['is still open', (id) => late(id)],
      ['does not exist', () => late('hold-9')],
    ])('is refused when the hold %s', async (_case, charge) => {
      const { id } = await hold(40);

      await expect(charge(id)).rejects.toThrow(
        'Late charge does not match an ended media reservation',
      );

      expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 40 });
    });

    it('is refused for another amount or person', async () => {
      const { id } = await hold(40);
      const reservation = { organizationId: ORG, reservationId: id };
      await world.service.releaseReservation(reservation);

      for (const charge of [late(id, 39), late(id, 40, 'user-2')])
        await expect(charge).rejects.toThrow('Late charge does not match');

      expect(world.wallet.balance).toBe(100);
    });

    it('checks the person against the media when the hold names nobody', async () => {
      const { id } = await hold(40);
      const reservation = { organizationId: ORG, reservationId: id };
      await world.service.releaseReservation(reservation);
      Object.assign(world.rows('creditReservation')[0], { actorUserId: null });
      const media = world.seed('ingredient', {
        id: 'video-1',
        organizationId: ORG,
        userId: 'user-2',
      });

      await expect(late(id)).rejects.toThrow('Late charge does not match');
      media.userId = MEMBER;
      await late(id);

      expect(world.wallet.balance).toBe(60);
    });
  });

  describe('a grant', () => {
    it('is added to the wallet, written down, and told to the open tabs', async () => {
      await hold(30);
      world.cachedAccess.add(ORG);

      await add(50, {
        actorUserId: MEMBER,
        billingAccountId: ACCOUNT,
        idempotencyKey: 'pack-1',
        metadata: { pack: 'small' },
        referenceId: 'checkout-1',
        referenceType: 'stripe-checkout',
      });

      expect(world.wallet).toMatchObject({ balance: 150, heldAmount: 30 });
      expect(ledger()).toMatchObject([
        {
          actorUserId: MEMBER,
          amount: 50,
          balanceAfter: 120,
          billingAccountId: ACCOUNT,
          category: ADD,
          description: 'Top-up',
          idempotencyKey: 'pack-1',
          metadata: {
            balanceBefore: 70,
            expiresAt: NEXT_YEAR.toISOString(),
            pack: 'small',
          },
          referenceId: 'checkout-1',
          referenceType: 'stripe-checkout',
          source: ActivitySource.PAY_AS_YOU_GO,
        },
      ]);
      expect(published()).toEqual([70, 120]);
      expect(world.cachedAccess).not.toContain(ORG);
    });

    // API-GENFEED-AI-7T: this write broke every grant once.
    it('marks the organization as one that has had credits', async () => {
      await add(50);

      expect(world.rows('organizationSetting')).toMatchObject([
        { hasEverHadCredits: true, organizationId: ORG },
        { hasEverHadCredits: false, organizationId: SISTER_ORG },
      ]);
    });

    it.each([
      CONFLICT,
      { code: 'P2010', meta: { code: '40001' } },
      { code: 'P2010', meta: { code: '40P01' } },
    ])(
      'starts from the new balance when another write came first (%j)',
      async (conflict) => {
        let isFirst = true;
        world.world.onQuery = (statement) => {
          if (statement !== 'creditTransaction.create' || !isFirst) return;
          isFirst = false;
          world.wallet.balance = 120;
          throw conflict;
        };

        await add(50);

        expect(world.wallet.balance).toBe(170);
        expect(ledger()).toMatchObject([
          { balanceAfter: 170, metadata: { balanceBefore: 120 } },
        ]);
        expect(published()).toEqual([170]);
      },
    );

    it('gives up after three conflicts and changes nothing', async () => {
      failWhen('creditTransaction.create', CONFLICT, 3);

      await expect(add(50)).rejects.toBe(CONFLICT);

      expect(world.transactions).toHaveLength(3);
      expectNothingHappened();
    });

    it('is refused when the organization moved to another billing account', async () => {
      await expect(
        add(50, { billingAccountId: 'account-2' }),
      ).rejects.toBeInstanceOf(CreditGrantBillingAccountMismatchException);

      expectNothingHappened();
    });

    // #4310: the first attempt can stop right after the ledger write. A repeat
    // finishes the rest for the organization that asks, without a second event.
    it('is added once for the same key and finishes what the first attempt left', async () => {
      const once = { idempotencyKey: 'referral-1' };
      await add(50, once);

      await add(50, once, SISTER_ORG);

      expect(world.wallet.balance).toBe(150);
      expect(ledger()).toHaveLength(1);
      expect(published(SISTER_ORG)).toEqual([]);
      expect(world.rows('organizationSetting')[1].hasEverHadCredits).toBe(true);
      expect([...world.cachedAccess]).toEqual([]);
    });

    it('can be part of the transaction of its caller and told afterwards', async () => {
      const input = {
        creditsToAdd: 50,
        description: 'Referral',
        expiresAt: NEXT_YEAR,
        options: undefined,
        organizationId: ORG,
        source: 'referral',
      };
      const grant = (work: () => void) =>
        world.prisma.$transaction(async (tx) => {
          const result = await world.service.addPromotionalCreditsInTransaction(
            input,
            tx,
          );
          work();
          return result;
        });

      await expect(
        grant(() => {
          throw new Error('Stopped');
        }),
      ).rejects.toThrow('Stopped');
      expectNothingHappened();

      const result = await grant(() => {});
      expect(result).toEqual({
        currentBalance: 100,
        newBalance: 150,
        wasApplied: true,
      });
      expect(world.events).toEqual([]);
      await world.service.publishCreditAddition(ORG, 50, result);
      expect(published()).toEqual([150]);
    });

    it('of nothing does not count as having had credits', async () => {
      await add(0);

      expect(world.rows('organizationSetting')[0].hasEverHadCredits).toBe(
        false,
      );
    });
  });

  describe('a refund', () => {
    it('puts credits back, the earned ones as earned', async () => {
      world.wallet.earnedBalance = 30;
      await deduct(80);

      await refund(25, { brandId: BRAND });

      expect(world.wallet).toMatchObject({
        balance: 45,
        earnedBalance: 30,
        earnedSpent: 0,
      });
      expect(ledger()[1]).toMatchObject({
        amount: 25,
        balanceAfter: 45,
        billingAccountId: ACCOUNT,
        brandId: BRAND,
        category: REFUND,
        metadata: { balanceBefore: 20, earnedAmount: 10 },
      });
      expect(published()).toEqual([20, 45]);
    });

    it('is given once for the same key', async () => {
      const once = { idempotencyKey: 'batch-refund-1' };

      await refund(10, once);
      await refund(10, once);
      await refund(5, { idempotencyKey: 'batch-refund-2' });

      expect(world.wallet.balance).toBe(115);
      expect(ledger()).toHaveLength(2);
      expect(published()).toEqual([110, 115]);
    });
  });

  describe('a plan reset', () => {
    it('replaces what is left of the plan and is written down', async () => {
      await reset(500, {
        metadata: { plan: 'pro' },
        referenceId: 'stripe-invoice:in_123',
        referenceType: 'stripe-invoice:subscription-grant',
      });

      expect(world.wallet.balance).toBe(500);
      // #1398: without the reference a repeated invoice resets twice.
      expect(ledger()).toMatchObject([
        {
          amount: 500,
          balanceAfter: 500,
          billingAccountId: ACCOUNT,
          category: RESET,
          description: 'Renewal',
          metadata: { balanceBefore: 100, plan: 'pro', retainedGrants: [] },
          referenceId: 'stripe-invoice:in_123',
          referenceType: 'stripe-invoice:subscription-grant',
          source: SubscriptionPlan.MONTHLY,
        },
      ]);
      expect(published()).toEqual([500]);
      expect(world.cachedAccess).not.toContain(ORG);
      expect(world.rows('organizationSetting')[0].hasEverHadCredits).toBe(true);
    });

    it('keeps earned credits and a top-up another organization bought', async () => {
      world.wallet.earnedBalance = 10;
      world.record(ADD, 95, {
        organizationId: SISTER_ORG,
        source: ActivitySource.PAY_AS_YOU_GO,
      });

      await reset(500);

      // 100 on the wallet: 10 earned and 90 left of the 95 bought.
      expect(world.wallet).toMatchObject({ balance: 600, earnedBalance: 10 });
      expect(ledger()[1].metadata).toMatchObject({
        retainedGrants: [{ amount: 90 }],
      });
    });

    it('keeps the unused plan credits of another organization', async () => {
      world.record(RESET, 80, {
        metadata: { planEndsAt: NEXT_YEAR.toISOString() },
        organizationId: SISTER_ORG,
        source: SubscriptionPlan.MONTHLY,
      });

      await reset(500);

      // 100 on the wallet: 80 of the other plan stay, the remaining 20 drop.
      expect(world.wallet.balance).toBe(580);
    });

    it('works while running generations hold more than the new plan gives', async () => {
      const { id } = await hold(90);

      await reset(20);
      expect(world.wallet).toMatchObject({ balance: 20, heldAmount: 90 });

      // The wallet owes the rest, and a grant that does not cover it still lands.
      await add(5);
      await world.service.settleReservation(settle(id, 90));
      expect(world.wallet).toMatchObject({ balance: -65, heldAmount: 0 });
    });

    it('does not count as having had credits when it leaves none', async () => {
      await reset(0);

      expect(world.wallet.balance).toBe(0);
      expect(world.rows('organizationSetting')[0].hasEverHadCredits).toBe(
        false,
      );
    });

    it('is refused when the organization moved to another billing account', async () => {
      await expect(
        reset(500, { billingAccountId: 'account-2' }),
      ).rejects.toBeInstanceOf(CreditGrantBillingAccountMismatchException);

      expectNothingHappened();
    });

    it('is refused when a newer reset replaced the one it was meant for', async () => {
      await reset(200);
      const [{ id: first }] = ledger();
      await reset(300, { replacesResetId: String(first) });

      await expect(
        reset(500, { replacesResetId: String(first) }),
      ).rejects.toBeInstanceOf(CreditResetSupersededException);

      expect(world.wallet.balance).toBe(300);
    });
  });

  describe('usage in a billing cycle', () => {
    const PERIOD = {
      cycleEndAt: new Date('2026-11-01T00:00:00.000Z'),
      cycleStartAt: new Date('2026-10-01T00:00:00.000Z'),
    };
    const day = (date: number) => ({
      createdAt: new Date(Date.UTC(2026, 9, date)),
    });
    const usage = (period: typeof PERIOD | null, balance: number) =>
      world.service.getCycleRemainingMetrics(ORG, period, balance);

    it('counts what was spent, also when a top-up keeps the balance above the plan', async () => {
      world.record(RESET, 5900, { ...day(2), balanceAfter: 5900 });
      world.record(ADD, 4000, { ...day(3), balanceAfter: 9900 });
      world.record(DEDUCT, 1500, { ...day(4), organizationId: SISTER_ORG });
      world.record(REFUND, 300, day(5));
      world.record(BYOK_USAGE, 20, day(6));
      world.record(DEDUCT, 7, { ...day(6), billingAccountId: 'account-2' });

      expect(await usage(PERIOD, 8700)).toEqual({
        cycleTotal: 9900,
        cycleUsed: 1200,
        remainingPercent: 87.88,
      });
    });

    it('starts from the balance before the cycle, and again at a reset', async () => {
      world.record(DEDUCT, 30, { balanceAfter: 100, createdAt: LAST_MONTH });
      world.record(DEDUCT, 50, { ...day(2), balanceAfter: 50 });
      expect(await usage(PERIOD, 50)).toMatchObject({
        cycleTotal: 100,
        cycleUsed: 50,
      });

      world.record(RESET, 5900, { ...day(3), balanceAfter: 5900 });
      world.record(DEDUCT, 100, { ...day(4), balanceAfter: 5800 });
      expect(await usage(PERIOD, 5800)).toMatchObject({
        cycleTotal: 5900,
        cycleUsed: 100,
      });
    });

    it('is never negative, and what is left never passes 100 percent', async () => {
      world.record(REFUND, 40, day(2));

      expect(await usage(PERIOD, 90)).toEqual({
        cycleTotal: 40,
        cycleUsed: 0,
        remainingPercent: 100,
      });
    });

    it('starts at the latest reset without a subscription', async () => {
      // No active plan, a 2,000 top-up, 1,434.8 spent.
      world.record(DEDUCT, 77, { createdAt: LAST_MONTH });
      world.record(RESET, 4, { ...day(1), balanceAfter: 4 });
      world.record(ADD, 2000, day(2));
      world.record(DEDUCT, 1434.8, day(3));

      const metrics = await usage(null, 569.2);

      expect(metrics.cycleTotal).toBe(2004);
      expect(metrics.cycleUsed).toBeCloseTo(1434.8, 5);
      expect(metrics.remainingPercent).toBe(28.4);
    });

    it('counts the whole ledger when there never was a reset', async () => {
      world.record(ADD, 1000, { createdAt: LAST_MONTH });
      world.record(DEDUCT, 250, day(2));

      expect(await usage(null, 750)).toEqual({
        cycleTotal: 1000,
        cycleUsed: 250,
        remainingPercent: 75,
      });
    });

    it('adds credits given back for a retry to the total, not to the usage', async () => {
      world.record(ADD, 1000, day(1));
      world.record(DEDUCT, 100, day(2));
      world.record(ADD, 30, day(3));

      expect(await usage(null, 930)).toMatchObject({
        cycleTotal: 1030,
        cycleUsed: 100,
      });
    });

    it('is empty for a wallet that never moved', async () => {
      expect(await usage(null, 0)).toEqual({
        cycleTotal: 0,
        cycleUsed: 0,
        remainingPercent: 0,
      });
    });
  });

  describe('what the wallet can pay', () => {
    it('leaves out what is held', async () => {
      await hold(64);

      const canPay = (credits: number) =>
        world.service.checkOrganizationCreditsAvailable(ORG, credits);
      expect(await canPay(36)).toBe(true);
      expect(await canPay(37)).toBe(false);
    });

    it('is always enough for something free', async () => {
      world.wallet.balance = 0;

      expect(
        await world.service.checkOrganizationCreditsAvailable(ORG, 0),
      ).toBe(true);
    });

    it('can be read inside the transaction of the caller', async () => {
      const isEnough = await world.prisma.$transaction((tx) =>
        world.service.checkOrganizationCreditsAvailable(ORG, 30, tx),
      );

      expect(isEnough).toBe(true);
    });

    it('is the same for every organization on the wallet, under its own name', async () => {
      await hold(10);

      expect(await world.service.getWalletSnapshot(SISTER_ORG)).toMatchObject({
        available: 90,
        billingAccountId: ACCOUNT,
        held: 10,
        organizationId: SISTER_ORG,
        settled: 100,
      });
      expect(world.rows('creditBalance')).toHaveLength(1);
    });

    it('is unknown, and no wallet is made, without a clear billing account', async () => {
      const [organization] = world.rows('organization');
      Object.assign(organization, { billingAccountId: null });
      world.seed('billingAccountOrganization', {
        billingAccountId: 'account-2',
        organizationId: ORG,
        status: 'LINKED',
      });
      world.wallet.organizationId = SISTER_ORG;

      await expect(available()).rejects.toThrow(
        'Billing account could not be resolved',
      );

      expect(world.rows('creditBalance')).toHaveLength(1);
    });

    it('is listed with where the credits came from, newest first', async () => {
      await add(50);
      await deduct(20);

      const { credits, total } =
        await world.service.getOrganizationCreditsWithExpiration(ORG);

      expect(total).toBe(130);
      expect(credits).toMatchObject([
        { balance: 20, source: ActivitySource.IMAGE_GENERATION },
        { balance: 50, source: ActivitySource.PAY_AS_YOU_GO },
      ]);
    });
  });

  describe('a hold', () => {
    it('lowers what can be spent and tells the open tabs', async () => {
      await hold(64);

      expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 64 });
      expect(published()).toEqual([36]);
    });

    it('is charged for what the work cost, and the rest is free again', async () => {
      const { id } = await hold(64);

      const snapshot = await world.service.settleReservation(settle(id, 50));

      expect(snapshot).toMatchObject({ available: 50, held: 0, settled: 50 });
      expect(ledger()).toMatchObject([{ amount: 50, balanceAfter: 50 }]);
      expect(published()).toEqual([36, 50]);
    });

    it('is given back when it is released', async () => {
      const { id } = await hold(64);

      await world.service.releaseReservation({
        organizationId: ORG,
        reservationId: id,
      });

      expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 0 });
      expect(ledger()).toEqual([]);
      expect(published()).toEqual([36, 100]);
    });

    it('cannot give back more than the wallet holds', async () => {
      const { id } = await hold(64);
      world.wallet.heldAmount = 60;

      await expect(
        world.service.releaseReservation({
          organizationId: ORG,
          reservationId: id,
        }),
      ).rejects.toThrow('Insufficient organization credits');

      expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 60 });
      expect(world.rows('creditReservation')).toMatchObject([
        { status: CreditReservationStatus.RESERVED },
      ]);
    });

    it('moves also when the open tabs cannot be told', async () => {
      world.world.onPublish = () => {
        throw new Error('redis down');
      };

      const { id } = await hold(64);
      const reservation = { organizationId: ORG, reservationId: id };
      expect(await world.service.releaseReservation(reservation)).toMatchObject(
        { available: 100 },
      );

      expect(world.problems).toEqual([
        'CreditsUtilsService failed to publish wallet balance',
        'CreditsUtilsService failed to publish wallet balance',
      ]);
    });

    it('can be split per output and found by its work', async () => {
      const { id } = await hold(64);

      await world.service.bindReservationOutput({
        amount: 24,
        expiresAt: NEXT_YEAR,
        organizationId: ORG,
        reservationId: id,
        workloadId: 'clip-1',
        workloadType: 'clip',
      });

      const find = (organizationId: string) =>
        world.service.findReservationForWorkload({
          organizationId,
          workloadId: 'clip-1',
          workloadType: 'clip',
        });
      expect(await find(ORG)).toMatchObject({ amount: 24 });
      expect(await find(SISTER_ORG)).toBeNull();
      expect(world.wallet.heldAmount).toBe(64);
    });
  });

  describe('the holds of an agent run', () => {
    const roundHold = (
      key: string,
      input: Partial<IReserveCreditsInput> = {},
    ) =>
      hold(10, {
        idempotencyKey: key,
        workloadId: 'run-1',
        workloadType: AGENT_LLM_ROUND_WORKLOAD_TYPE,
        ...input,
      });

    it('are given back when it stops, and nothing else is', async () => {
      await roundHold('round-1');
      await roundHold('round-2');
      const settled = await roundHold('round-3');
      await world.service.settleReservation(settle(settled.id, 10));
      await roundHold('tool', { workloadType: 'tool' });
      await roundHold('other-run', { workloadId: 'run-2' });
      await roundHold('other-org', { organizationId: SISTER_ORG });
      world.events.length = 0;

      const publish = await world.prisma.$transaction((tx) =>
        world.service.releaseAgentRoundHolds(tx, ORG, 'run-1'),
      );

      expect(
        world.rows('creditReservation').map(({ status }) => status),
      ).toEqual([
        CreditReservationStatus.RELEASED,
        CreditReservationStatus.RELEASED,
        CreditReservationStatus.SETTLED,
        CreditReservationStatus.RESERVED,
        CreditReservationStatus.RESERVED,
        CreditReservationStatus.RESERVED,
      ]);
      expect(world.wallet).toMatchObject({ balance: 90, heldAmount: 30 });
      expect(world.events).toEqual([]);
      await publish?.();
      expect(published()).toEqual([60]);
    });

    it('say nothing when none is open', async () => {
      const { id } = await roundHold('round-1');
      await world.service.settleReservation(settle(id, 10));

      const publish = await world.prisma.$transaction((tx) =>
        world.service.releaseAgentRoundHolds(tx, ORG, 'run-1'),
      );

      expect(publish).toBeUndefined();
    });

    const reply = (
      reservationId: string,
      write: (tx: PrismaTransactionClient, balance: number) => Promise<void>,
      overflow?: number,
      lockRun = async () => {},
    ) =>
      world.service.settleReservation(settle(reservationId, 10), {
        lockRun,
        ...(overflow
          ? {
              overflow: {
                creditsToDeduct: overflow,
                description: 'Rest of the reply',
                options: undefined,
                organizationId: ORG,
                source: ActivitySource.SCRIPT,
                url: 'agent',
                userId: MEMBER,
              },
            }
          : {}),
        write,
      });

    it('pay the reply together with its message, and the tabs hear of it after', async () => {
      const { id } = await roundHold('round-1');
      world.events.length = 0;
      const steps: unknown[] = [];

      await reply(
        id,
        async (_tx, balance) => {
          steps.push(balance, world.wallet.balance, world.events.length);
        },
        undefined,
        async () => {
          steps.push('run locked', world.wallet.balance);
        },
      );

      expect(steps).toEqual(['run locked', 100, 90, 90, 0]);
      expect(published()).toEqual([90]);
    });

    it('stay when the message cannot be saved', async () => {
      const { id } = await roundHold('round-1');
      world.events.length = 0;

      await expect(
        reply(
          id,
          async () => {
            throw new Error('No room for the message');
          },
          5,
        ),
      ).rejects.toThrow('No room for the message');

      expect(world.wallet).toMatchObject({ balance: 100, heldAmount: 10 });
      expect(ledger()).toEqual([]);
      expect(world.events).toEqual([]);
    });

    it('pay a reply that cost more than was held once', async () => {
      const { id } = await roundHold('round-1');
      const balances: number[] = [];
      const save = async (_tx: PrismaTransactionClient, balance: number) => {
        balances.push(balance);
      };

      await reply(id, save, 5);
      expect(world.cachedAccess).not.toContain(ORG);
      await reply(id, save, 7);

      expect(balances).toEqual([85, 85]);
      expect(ledger().map(({ amount }) => amount)).toEqual([10, 5]);
      expect(world.wallet).toMatchObject({ balance: 85, heldAmount: 0 });
    });
  });
});
