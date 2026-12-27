import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { CreditGrantBillingAccountMismatchException } from '@api/exceptions/business-logic.exception';
import type { PrismaTransactionClient } from '@api/helpers/utils/transaction/transaction.util';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import {
  ActivitySource,
  CreditTransactionCategory,
  SubscriptionPlan,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

describe('CreditsUtilsService', () => {
  const loggerService = createMockLogger();
  const prisma = {
    brand: { findFirst: vi.fn() },
    creditTransaction: { findFirst: vi.fn() },
    organization: { findFirst: vi.fn() },
    subscription: { findFirst: vi.fn() },
    user: { findFirst: vi.fn() },
  };
  const billingAccountsService = {
    resolveForOrganization: vi.fn(),
  };
  const creditReservationService = {
    release: vi.fn(),
    releaseInTransaction: vi.fn(),
    reserve: vi.fn(),
    settle: vi.fn(),
  };
  const creditBalanceService = {
    applyDelta: vi.fn(),
    findByOrganization: vi.fn(),
    getOrCreateBalance: vi.fn(),
    toSnapshot: vi.fn(),
    updateBalance: vi.fn(),
  };
  const creditTransactionsService = {
    createTransactionEntry: vi.fn(),
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
    getLatestTransactionBeforeDate: vi.fn(),
    getLatestWalletResetAt: vi.fn(),
    getOrganizationTransactions: vi.fn(),
    getOrganizationTransactionsInRange: vi.fn(),
  };
  const organizationSettingsService = {
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
    patch: vi.fn(),
  };
  const websocketService = { emit: vi.fn() };
  const accessBootstrapCacheService = { invalidateForOrganization: vi.fn() };

  const txCreditTransactionFindFirst = vi.fn();
  const txCreditTransactionFindMany = vi.fn();
  const txClient = {
    billingAccount: { findFirst: async () => ({ id: 'ba_1' }) },
    organization: {
      findFirst: async () => ({ billingAccountId: 'ba_1', id: 'org_1' }),
    },
    creditTransaction: {
      findFirst: txCreditTransactionFindFirst,
      findMany: txCreditTransactionFindMany,
    },
  } as unknown as PrismaTransactionClient;
  const transactionUtil = {
    runInTransaction: vi.fn(
      async (fn: (tx: PrismaTransactionClient) => Promise<unknown>) =>
        fn(txClient),
    ),
  };

  function buildService(
    transactions = transactionUtil as unknown as TransactionUtil,
  ): CreditsUtilsService {
    return new CreditsUtilsService(
      loggerService,
      asPrismaService(prisma),
      billingAccountsService as unknown as BillingAccountsService,
      creditBalanceService as unknown as CreditBalanceService,
      creditReservationService as unknown as CreditReservationService,
      creditTransactionsService as unknown as CreditTransactionsService,
      organizationSettingsService as unknown as OrganizationSettingsService,
      websocketService as unknown as NotificationsPublisherService,
      accessBootstrapCacheService as unknown as AccessBootstrapCacheService,
      transactions,
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    creditTransactionsService.createTransactionEntry.mockReset();
    creditBalanceService.getOrCreateBalance.mockReset();
    prisma.organization.findFirst.mockResolvedValue({ id: 'org_1' });
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.brand.findFirst.mockResolvedValue(null);
    prisma.subscription.findFirst.mockResolvedValue(null);
    prisma.creditTransaction.findFirst.mockResolvedValue(null);
    txCreditTransactionFindFirst.mockResolvedValue(null);
    txCreditTransactionFindMany.mockResolvedValue([]);
    billingAccountsService.resolveForOrganization.mockResolvedValue({
      id: 'ba_1',
    });
    creditBalanceService.findByOrganization.mockResolvedValue({
      balance: 100,
      heldAmount: 0,
    });
    creditBalanceService.getOrCreateBalance.mockResolvedValue({
      balance: 100,
      billingAccountId: 'ba_1',
      heldAmount: 0,
      id: 'bal_1',
      organizationId: 'org_1',
      version: 1,
    });
    creditBalanceService.toSnapshot.mockImplementation(
      (row: {
        balance: number;
        billingAccountId?: string;
        earnedBalance?: number;
        heldAmount?: number;
        id: string;
        organizationId: string;
        version?: number;
      }) => ({
        available: row.balance - (row.heldAmount ?? 0),
        billingAccountId: row.billingAccountId ?? null,
        earned: row.earnedBalance ?? 0,
        held: row.heldAmount ?? 0,
        id: row.id,
        organizationId: row.organizationId,
        settled: row.balance,
        version: row.version ?? 0,
      }),
    );
    creditBalanceService.applyDelta.mockResolvedValue({
      available: 60,
      billingAccountId: 'ba_1',
      held: 0,
      id: 'bal_1',
      organizationId: 'org_1',
      settled: 60,
      version: 2,
    });
    creditBalanceService.updateBalance.mockResolvedValue({ balance: 60 });
    creditTransactionsService.createTransactionEntry.mockResolvedValue({});
    creditTransactionsService.findOne.mockResolvedValue(null);
    organizationSettingsService.findOne.mockResolvedValue(null);
  });

  describe('deductCreditsFromOrganization', () => {
    it('completes while its transaction holds the only free connection', async () => {
      let isTransactionOpen = false;
      billingAccountsService.resolveForOrganization.mockImplementation(
        async (_organizationId: string, client?: PrismaTransactionClient) => {
          if (isTransactionOpen && client !== txClient) {
            throw new Error('No free connection outside the transaction');
          }
          return { id: 'ba_1' };
        },
      );
      transactionUtil.runInTransaction.mockImplementationOnce(async (fn) => {
        isTransactionOpen = true;
        return await fn(txClient).finally(() => {
          isTransactionOpen = false;
        });
      });

      await expect(
        buildService().deductCreditsFromOrganization(
          'org_1',
          'user_1',
          40,
          'test deduct',
        ),
      ).resolves.not.toThrow();
    });

    it('runs balance read + write + ledger entry on the transaction client', async () => {
      const service = buildService();

      await service.deductCreditsFromOrganization(
        'org_1',
        'user_1',
        40,
        'test deduct',
      );

      expect(transactionUtil.runInTransaction).toHaveBeenCalledTimes(1);
      // Serializable isolation is what actually prevents concurrent double-spend
      expect(transactionUtil.runInTransaction).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({ isolationLevel: 'Serializable' }),
      );
      expect(creditBalanceService.applyDelta).toHaveBeenCalledWith(
        'org_1',
        {
          balanceDelta: -40,
          billingAccountId: 'ba_1',
          maxOverdraftCredits: 0,
          trackEarnedSpend: true,
        },
        txClient,
        undefined,
      );
      expect(
        creditTransactionsService.createTransactionEntry,
      ).toHaveBeenCalledWith(
        'org_1',
        expect.anything(),
        40,
        100,
        60,
        expect.anything(),
        'test deduct',
        undefined,
        txClient,
        expect.objectContaining({
          actorUserId: 'user_1',
          billingAccountId: 'ba_1',
        }),
      );
    });

    it('records the brand on the deduction ledger entry', async () => {
      const service = buildService();

      await service.deductCreditsFromOrganization(
        'org_1',
        'user_1',
        40,
        'branded deduct',
        undefined,
        { brandId: 'brand_1' },
      );

      expect(
        creditTransactionsService.createTransactionEntry,
      ).toHaveBeenCalledWith(
        'org_1',
        expect.anything(),
        40,
        100,
        60,
        expect.anything(),
        'branded deduct',
        undefined,
        txClient,
        expect.objectContaining({ brandId: 'brand_1' }),
      );
    });

    it('leaves org-level deductions brandless', async () => {
      const service = buildService();

      await service.deductCreditsFromOrganization(
        'org_1',
        'user_1',
        40,
        'org deduct',
        undefined,
        { brandId: null },
      );

      const options =
        creditTransactionsService.createTransactionEntry.mock.calls[0][9];
      expect(options).not.toHaveProperty('brandId');
    });

    it('skips an idempotent deduction when the ledger reference already exists', async () => {
      const service = buildService();
      txCreditTransactionFindFirst.mockResolvedValue({
        id: 'txn_existing',
      });

      await service.deductCreditsFromOrganization(
        'org_1',
        'user_1',
        40,
        'Fleet voice clone compute',
        undefined,
        {
          referenceId: 'fleet-job-1',
          referenceType: 'fleet:voice-clone',
        },
      );

      expect(txCreditTransactionFindFirst).toHaveBeenCalledWith({
        where: {
          category: expect.anything(),
          isDeleted: false,
          organizationId: 'org_1',
          referenceId: 'fleet-job-1',
          referenceType: 'fleet:voice-clone',
        },
      });
      expect(creditBalanceService.updateBalance).not.toHaveBeenCalled();
      expect(
        creditTransactionsService.createTransactionEntry,
      ).not.toHaveBeenCalled();
    });

    it('matches the global idempotency index and skips duplicate deduction side effects', async () => {
      const service = buildService();
      txCreditTransactionFindFirst.mockResolvedValue({
        balanceAfter: 60,
        organizationId: 'org_original',
      });

      await service.deductCreditsFromOrganization(
        'org_1',
        'user_1',
        40,
        'referral reversal',
        undefined,
        { idempotencyKey: 'referral-reward-reversal:reward_1:4000' },
      );

      expect(txCreditTransactionFindFirst).toHaveBeenCalledWith({
        where: {
          idempotencyKey: 'referral-reward-reversal:reward_1:4000',
          isDeleted: false,
        },
      });
      expect(creditBalanceService.applyDelta).not.toHaveBeenCalled();
      expect(websocketService.emit).not.toHaveBeenCalled();
    });

    // #4310: a reaper-driven retry of a deduction (same idempotency key)
    // replays this branch after the original attempt already committed the
    // balance/ledger write. The access-bootstrap cache must still be
    // invalidated on every replay so a stale cache can't outlive the retry —
    // only the websocket/activity emits are replay-guarded.
    it('invalidates the access-bootstrap cache on a replayed deduction without re-emitting balance events', async () => {
      const service = buildService();
      txCreditTransactionFindFirst.mockResolvedValue({
        balanceAfter: 60,
        organizationId: 'org_original',
      });

      await service.deductCreditsFromOrganization(
        'org_1',
        'user_1',
        40,
        'referral reversal',
        undefined,
        { idempotencyKey: 'referral-reward-reversal:reward_1:4000' },
      );

      expect(
        accessBootstrapCacheService.invalidateForOrganization,
      ).toHaveBeenCalledWith('org_1');
      expect(websocketService.emit).not.toHaveBeenCalled();
    });
  });

  describe('addOrganizationCreditsWithExpiration', () => {
    it.each([
      { code: 'P2034' },
      { code: 'P2010', meta: { code: '40001' } },
      { code: 'P2010', meta: { code: '40P01' } },
    ])(
      'retries an aborted grant with a fresh balance and publishes once (%j)',
      async (conflict) => {
        const service = buildService();
        const expiresAt = new Date('2027-01-01T00:00:00Z');
        creditTransactionsService.createTransactionEntry.mockRejectedValueOnce(
          conflict,
        );
        for (const balance of [100, 120]) {
          creditBalanceService.getOrCreateBalance.mockResolvedValueOnce({
            balance,
            billingAccountId: 'ba_1',
            heldAmount: 0,
            id: 'bal_1',
            organizationId: 'org_1',
            version: balance,
          });
        }

        await service.addOrganizationCreditsWithExpiration(
          'org_1',
          50,
          'stripe',
          'renewal credits',
          expiresAt,
        );

        expect(transactionUtil.runInTransaction).toHaveBeenCalledTimes(2);
        expect(creditBalanceService.updateBalance).toHaveBeenNthCalledWith(
          1,
          'org_1',
          150,
          'ba_1',
          txClient,
        );
        expect(creditBalanceService.updateBalance).toHaveBeenNthCalledWith(
          2,
          'org_1',
          170,
          'ba_1',
          txClient,
        );
        expect(
          creditTransactionsService.createTransactionEntry,
        ).toHaveBeenLastCalledWith(
          'org_1',
          expect.anything(),
          50,
          120,
          170,
          'stripe',
          'renewal credits',
          expiresAt,
          txClient,
          { billingAccountId: 'ba_1' },
        );
        expect(websocketService.emit).toHaveBeenCalledExactlyOnceWith(
          '/credits/org_1',
          { balance: 170 },
          { brandId: null, organizationId: 'org_1' },
        );
        expect(
          accessBootstrapCacheService.invalidateForOrganization,
        ).toHaveBeenCalledExactlyOnceWith('org_1');
      },
    );

    it('surfaces the last serialization conflict after three aborted attempts without publishing', async () => {
      const service = buildService();
      const conflict = { code: 'P2034' };
      creditTransactionsService.createTransactionEntry
        .mockRejectedValueOnce(conflict)
        .mockRejectedValueOnce(conflict)
        .mockRejectedValueOnce(conflict);

      await expect(
        service.addOrganizationCreditsWithExpiration(
          'org_1',
          50,
          'stripe',
          'renewal credits',
          new Date('2027-01-01T00:00:00Z'),
        ),
      ).rejects.toBe(conflict);

      expect(transactionUtil.runInTransaction).toHaveBeenCalledTimes(3);
      expect(websocketService.emit).not.toHaveBeenCalled();
      expect(
        accessBootstrapCacheService.invalidateForOrganization,
      ).not.toHaveBeenCalled();
    });

    it('surfaces other ledger failures without retrying or publishing', async () => {
      const service = buildService();
      const failure = new Error('ledger unavailable');
      creditTransactionsService.createTransactionEntry.mockRejectedValueOnce(
        failure,
      );

      await expect(
        service.addOrganizationCreditsWithExpiration(
          'org_1',
          50,
          'stripe',
          'renewal credits',
          new Date('2027-01-01T00:00:00Z'),
        ),
      ).rejects.toBe(failure);

      expect(transactionUtil.runInTransaction).toHaveBeenCalledTimes(1);
      expect(websocketService.emit).not.toHaveBeenCalled();
      expect(
        accessBootstrapCacheService.invalidateForOrganization,
      ).not.toHaveBeenCalled();
    });

    it('threads the transaction client through balance write and ledger entry', async () => {
      const service = buildService();
      const expiresAt = new Date('2027-01-01T00:00:00Z');

      await service.addOrganizationCreditsWithExpiration(
        'org_1',
        50,
        'stripe',
        'renewal credits',
        expiresAt,
      );

      expect(transactionUtil.runInTransaction).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({ isolationLevel: 'Serializable' }),
      );
      expect(creditBalanceService.updateBalance).toHaveBeenCalledWith(
        'org_1',
        150,
        'ba_1',
        txClient,
      );
      expect(
        creditTransactionsService.createTransactionEntry,
      ).toHaveBeenCalledWith(
        'org_1',
        expect.anything(),
        50,
        100,
        150,
        'stripe',
        'renewal credits',
        expiresAt,
        txClient,
        { billingAccountId: 'ba_1' },
      );
    });

    it('writes to the pinned billing account and keeps the pin off the ledger row', async () => {
      const service = buildService();

      await service.addOrganizationCreditsWithExpiration(
        'org_1',
        50,
        'stripe',
        'renewal credits',
        new Date('2027-01-01T00:00:00Z'),
        { billingAccountId: 'ba_1' },
      );

      expect(creditBalanceService.updateBalance).toHaveBeenCalledWith(
        'org_1',
        150,
        'ba_1',
        txClient,
      );
      // The pin is a write guard, not a transaction option: it must not reach
      // the ledger entry as if it were a reference or idempotency key. The
      // row carries the wallet's account, which is what the pin proved.
      expect(
        creditTransactionsService.createTransactionEntry.mock.calls[0][9],
      ).toEqual({ billingAccountId: 'ba_1' });
    });

    it('aborts inside the transaction when the wallet resolves to a different billing account', async () => {
      const service = buildService();
      billingAccountsService.resolveForOrganization.mockResolvedValue({
        id: 'ba_2',
      });
      creditBalanceService.getOrCreateBalance.mockResolvedValue({
        balance: 100,
        billingAccountId: 'ba_2',
        heldAmount: 0,
        id: 'bal_2',
        organizationId: 'org_1',
        version: 1,
      });

      await expect(
        service.addOrganizationCreditsWithExpiration(
          'org_1',
          50,
          'stripe',
          'renewal credits',
          new Date('2027-01-01T00:00:00Z'),
          { billingAccountId: 'ba_1' },
        ),
      ).rejects.toBeInstanceOf(CreditGrantBillingAccountMismatchException);

      expect(creditBalanceService.updateBalance).not.toHaveBeenCalled();
      expect(
        creditTransactionsService.createTransactionEntry,
      ).not.toHaveBeenCalled();
      expect(websocketService.emit).not.toHaveBeenCalled();
    });

    it('persists a caller-provided idempotency key on the ledger entry', async () => {
      const service = buildService();

      await service.addOrganizationCreditsWithExpiration(
        'org_1',
        50,
        'credits-referral',
        'referral reward',
        new Date('2027-01-01T00:00:00Z'),
        { idempotencyKey: 'referral-reward-grant:reward_1' },
      );

      expect(txCreditTransactionFindFirst).toHaveBeenCalledWith({
        where: {
          idempotencyKey: 'referral-reward-grant:reward_1',
          isDeleted: false,
        },
      });
      expect(
        creditTransactionsService.createTransactionEntry,
      ).toHaveBeenCalledWith(
        'org_1',
        expect.anything(),
        50,
        100,
        150,
        'credits-referral',
        'referral reward',
        expect.any(Date),
        txClient,
        expect.objectContaining({
          idempotencyKey: 'referral-reward-grant:reward_1',
        }),
      );
    });

    it('reuses a global idempotency row without mutating a fallback organization', async () => {
      const service = buildService();
      txCreditTransactionFindFirst.mockResolvedValue({
        balanceAfter: 150,
        organizationId: 'org_original',
      });

      await service.addOrganizationCreditsWithExpiration(
        'org_fallback',
        50,
        'credits-referral',
        'referral reward',
        new Date('2027-01-01T00:00:00Z'),
        { idempotencyKey: 'referral-reward-grant:reward_1' },
      );

      expect(txCreditTransactionFindFirst).toHaveBeenCalledWith({
        where: {
          idempotencyKey: 'referral-reward-grant:reward_1',
          isDeleted: false,
        },
      });
      expect(creditBalanceService.updateBalance).not.toHaveBeenCalled();
      expect(
        creditTransactionsService.createTransactionEntry,
      ).not.toHaveBeenCalled();
      expect(websocketService.emit).not.toHaveBeenCalled();
    });

    // #4310: a reaper-driven retry of a referral-reward grant (same
    // idempotency key) replays this branch after the original attempt
    // already committed the balance/ledger write but crashed before the
    // post-transaction side effects ran. hasEverHadCredits and the
    // access-bootstrap cache must still be brought up to date on the
    // *caller's* organizationId on every replay — only the websocket balance
    // emit is replay-guarded, since that event already fired once.
    it('writes hasEverHadCredits and invalidates the access-bootstrap cache on a replayed grant', async () => {
      const service = buildService();
      txCreditTransactionFindFirst.mockResolvedValue({
        balanceAfter: 150,
        organizationId: 'org_original',
      });
      organizationSettingsService.findOne.mockResolvedValue({
        hasEverHadCredits: false,
        id: 'settings_fallback',
      });

      await service.addOrganizationCreditsWithExpiration(
        'org_fallback',
        50,
        'credits-referral',
        'referral reward',
        new Date('2027-01-01T00:00:00Z'),
        { idempotencyKey: 'referral-reward-grant:reward_1' },
      );

      expect(organizationSettingsService.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: 'org_fallback' }),
      );
      expect(organizationSettingsService.patch).toHaveBeenCalledWith(
        'settings_fallback',
        { hasEverHadCredits: true },
      );
      expect(
        accessBootstrapCacheService.invalidateForOrganization,
      ).toHaveBeenCalledWith('org_fallback');
      expect(websocketService.emit).not.toHaveBeenCalled();
    });

    // API-GENFEED-AI-7T: `OrganizationSetting` has no `isDeleted` column, so a
    // `scopedWhere` filter made Prisma reject the lookup and every grant that
    // reached this point threw PrismaClientValidationError.
    it('looks up organization settings without a soft-delete filter the model lacks', async () => {
      const service = buildService();
      organizationSettingsService.findOne.mockResolvedValue({
        hasEverHadCredits: false,
        id: 'settings_1',
      });

      await service.addOrganizationCreditsWithExpiration(
        'org_1',
        50,
        'credits-subscription',
        'monthly grant',
        new Date('2027-01-01T00:00:00Z'),
      );

      expect(organizationSettingsService.findOne).toHaveBeenCalledWith({
        organizationId: 'org_1',
      });
    });
  });

  describe('getCycleRemainingMetrics', () => {
    const cycleStart = new Date('2026-10-01T00:00:00.000Z');
    const cycleEnd = new Date('2026-11-01T00:00:00.000Z');

    it('reports spend from the ledger even when a top-up keeps the balance above the plan', async () => {
      creditTransactionsService.getLatestTransactionBeforeDate.mockResolvedValue(
        { balanceAfter: 0 },
      );
      creditTransactionsService.getOrganizationTransactionsInRange.mockResolvedValue(
        [
          { amount: 5900, balanceAfter: 5900, category: 'reset' },
          { amount: 4000, balanceAfter: 9900, category: 'add' },
          { amount: 1500, balanceAfter: 8400, category: 'deduct' },
          { amount: 300, balanceAfter: 8700, category: 'refund' },
          { amount: 20, balanceAfter: 8700, category: 'byok-usage' },
        ],
      );

      const metrics = await buildService().getCycleRemainingMetrics(
        'org_1',
        { cycleEndAt: cycleEnd, cycleStartAt: cycleStart },
        8700,
      );

      expect(metrics.cycleUsed).toBe(1200);
      expect(metrics.cycleTotal).toBe(9900);
    });

    it('ignores spend from before the latest reset', async () => {
      creditTransactionsService.getLatestTransactionBeforeDate.mockResolvedValue(
        { balanceAfter: 100 },
      );
      creditTransactionsService.getOrganizationTransactionsInRange.mockResolvedValue(
        [
          { amount: 50, balanceAfter: 50, category: 'deduct' },
          { amount: 5900, balanceAfter: 5900, category: 'reset' },
          { amount: 100, balanceAfter: 5800, category: 'deduct' },
        ],
      );

      const metrics = await buildService().getCycleRemainingMetrics(
        'org_1',
        { cycleEndAt: cycleEnd, cycleStartAt: cycleStart },
        5800,
      );

      expect(metrics.cycleUsed).toBe(100);
    });

    it('never reports negative usage when refunds outweigh spend', async () => {
      creditTransactionsService.getLatestTransactionBeforeDate.mockResolvedValue(
        null,
      );
      creditTransactionsService.getOrganizationTransactionsInRange.mockResolvedValue(
        [{ amount: 40, balanceAfter: 40, category: 'refund' }],
      );

      const metrics = await buildService().getCycleRemainingMetrics(
        'org_1',
        { cycleEndAt: cycleEnd, cycleStartAt: cycleStart },
        40,
      );

      expect(metrics.cycleUsed).toBe(0);
    });
  });

  describe('getCycleRemainingMetrics without a subscription period', () => {
    it('reads the ledger since the last reset when there is no subscription period', async () => {
      // The review org: no active plan, a 2,000 top-up, 1,434.8 spent.
      creditTransactionsService.getLatestWalletResetAt.mockResolvedValue(
        new Date('2026-10-01T00:00:00.000Z'),
      );
      creditTransactionsService.getLatestTransactionBeforeDate.mockResolvedValue(
        null,
      );
      creditTransactionsService.getOrganizationTransactionsInRange.mockResolvedValue(
        [
          { amount: 4, balanceAfter: 4, category: 'reset' },
          { amount: 2000, balanceAfter: 2004, category: 'add' },
          { amount: 1434.8, balanceAfter: 569.2, category: 'deduct' },
        ],
      );

      const metrics = await buildService().getCycleRemainingMetrics(
        'org_1',
        null,
        569.2,
      );

      expect(metrics.cycleUsed).toBeCloseTo(1434.8, 5);
      expect(metrics.cycleTotal).toBe(2004);
      expect(metrics.remainingPercent).toBeCloseTo(28.4, 1);
    });

    it('starts the ledger window at the latest reset, and reads a supplied window as given', async () => {
      const resetAt = new Date('2026-10-01T00:00:00.000Z');
      creditTransactionsService.getLatestWalletResetAt.mockResolvedValue(
        resetAt,
      );
      creditTransactionsService.getLatestTransactionBeforeDate.mockResolvedValue(
        null,
      );
      creditTransactionsService.getOrganizationTransactionsInRange.mockResolvedValue(
        [],
      );
      const service = buildService();

      await service.getCycleRemainingMetrics('org_1', null, 0);
      await service.getCycleRemainingMetrics(
        'org_1',
        {
          cycleEndAt: new Date('2026-12-01T00:00:00.000Z'),
          cycleStartAt: new Date('2026-11-01T00:00:00.000Z'),
        },
        0,
      );

      const rangeStarts =
        creditTransactionsService.getOrganizationTransactionsInRange.mock.calls.map(
          ([, start]) => start,
        );
      expect(rangeStarts).toEqual([
        resetAt,
        new Date('2026-11-01T00:00:00.000Z'),
      ]);
      expect(
        creditTransactionsService.getLatestWalletResetAt,
      ).toHaveBeenCalledTimes(1);
    });

    it('counts the whole ledger when the organization never had a reset', async () => {
      creditTransactionsService.getLatestWalletResetAt.mockResolvedValue(null);
      creditTransactionsService.getLatestTransactionBeforeDate.mockResolvedValue(
        null,
      );
      creditTransactionsService.getOrganizationTransactionsInRange.mockResolvedValue(
        [
          { amount: 1000, balanceAfter: 1000, category: 'add' },
          { amount: 250, balanceAfter: 750, category: 'deduct' },
        ],
      );

      const metrics = await buildService().getCycleRemainingMetrics(
        'org_1',
        null,
        750,
      );

      expect(metrics).toEqual({
        cycleTotal: 1000,
        cycleUsed: 250,
        remainingPercent: 75,
      });
    });

    it('keeps a retry credit back as extra balance: it raises the total, not the usage', async () => {
      creditTransactionsService.getLatestWalletResetAt.mockResolvedValue(null);
      creditTransactionsService.getLatestTransactionBeforeDate.mockResolvedValue(
        null,
      );
      creditTransactionsService.getOrganizationTransactionsInRange.mockResolvedValue(
        [
          { amount: 1000, balanceAfter: 1000, category: 'add' },
          { amount: 100, balanceAfter: 900, category: 'deduct' },
          { amount: 30, balanceAfter: 930, category: 'add' },
        ],
      );

      const metrics = await buildService().getCycleRemainingMetrics(
        'org_1',
        null,
        930,
      );

      expect(metrics.cycleUsed).toBe(100);
      expect(metrics.cycleTotal).toBe(1030);
    });
  });

  describe('refundOrganizationCredits', () => {});

  it('does not move balance or emit another event when a refund is replayed', async () => {
    const service = buildService();
    txCreditTransactionFindFirst.mockResolvedValueOnce({
      id: 'refund',
      balanceAfter: 110,
    });
    await service.refundOrganizationCredits(
      'org_1',
      10,
      'system',
      'refund',
      new Date('2027-01-01T00:00:00Z'),
      { idempotencyKey: 'batch-refund:batch:1' },
    );
    expect(txCreditTransactionFindFirst).toHaveBeenCalledWith({
      where: {
        organizationId: 'org_1',
        isDeleted: false,
        category: 'refund',
        idempotencyKey: 'batch-refund:batch:1',
      },
      select: { balanceAfter: true },
    });
    expect(creditBalanceService.updateBalance).not.toHaveBeenCalled();
    expect(
      creditTransactionsService.createTransactionEntry,
    ).not.toHaveBeenCalled();
    expect(websocketService.emit).not.toHaveBeenCalled();
  });

  describe('resetOrganizationCredits', () => {
    it('threads the transaction client', async () => {
      const service = buildService();

      await service.resetOrganizationCredits('org_1', 500, 'system', 'reset');

      expect(creditBalanceService.updateBalance).toHaveBeenCalledWith(
        'org_1',
        500,
        'ba_1',
        txClient,
        { maxOverdraftCredits: 0 },
      );
      expect(
        creditTransactionsService.createTransactionEntry,
      ).toHaveBeenCalledWith(
        'org_1',
        expect.anything(),
        500,
        100,
        500,
        'system',
        'reset',
        undefined,
        txClient,
        { billingAccountId: 'ba_1', metadata: { retainedGrants: [] } },
      );
    });

    it('keeps a top-up that another organization bought for the same wallet', async () => {
      const service = buildService();
      const topUp = {
        amount: 60,
        billingAccountId: 'ba_1',
        category: CreditTransactionCategory.ADD,
        metadata: {},
        organizationId: 'org_2',
        source: ActivitySource.PAY_AS_YOU_GO,
      };
      // Answers like the ledger: the row is visible to a read of the billing
      // account, not to a read of the resetting organization's own rows.
      txCreditTransactionFindMany.mockImplementation(
        async ({
          where,
        }: {
          where: {
            category: string | { in: string[] };
            OR?: { billingAccountId?: string }[];
          };
        }) =>
          typeof where.category === 'object' &&
          where.category.in.includes(topUp.category) &&
          where.OR?.some(
            (branch) => branch.billingAccountId === topUp.billingAccountId,
          )
            ? [topUp]
            : [],
      );

      await service.resetOrganizationCredits('org_1', 500, 'system', 'reset');

      // 100 on the wallet: 60 bought and 40 left of the old plan allocation.
      expect(creditBalanceService.updateBalance).toHaveBeenCalledWith(
        'org_1',
        560,
        'ba_1',
        txClient,
        { maxOverdraftCredits: 0 },
      );
    });

    it('keeps the unused plan usage of another organization on the same wallet', async () => {
      const service = buildService();
      const resets = [
        {
          amount: 80,
          createdAt: new Date(),
          id: 'reset_2',
          metadata: { planEndsAt: '2999-01-01T00:00:00.000Z' },
          organizationId: 'org_2',
          source: SubscriptionPlan.MONTHLY,
        },
      ];
      txCreditTransactionFindMany.mockImplementation(
        async ({ where }: { where: { category: string } }) =>
          where.category === CreditTransactionCategory.RESET ? resets : [],
      );

      await service.resetOrganizationCredits('org_1', 500, 'system', 'reset');

      // 100 on the wallet: 80 of the other plan stay, the remaining 20 drop.
      expect(creditBalanceService.updateBalance).toHaveBeenCalledWith(
        'org_1',
        580,
        'ba_1',
        txClient,
        { maxOverdraftCredits: 0 },
      );
    });

    it('aborts the reset when the wallet resolves to a different billing account', async () => {
      const service = buildService();
      billingAccountsService.resolveForOrganization.mockResolvedValue({
        id: 'ba_2',
      });
      creditBalanceService.getOrCreateBalance.mockResolvedValue({
        balance: 100,
        billingAccountId: 'ba_2',
        heldAmount: 0,
        id: 'bal_2',
        organizationId: 'org_1',
        version: 1,
      });

      await expect(
        service.resetOrganizationCredits('org_1', 500, 'system', 'reset', {
          billingAccountId: 'ba_1',
        }),
      ).rejects.toBeInstanceOf(CreditGrantBillingAccountMismatchException);

      expect(creditBalanceService.updateBalance).not.toHaveBeenCalled();
      expect(
        creditTransactionsService.createTransactionEntry,
      ).not.toHaveBeenCalled();
      expect(websocketService.emit).not.toHaveBeenCalled();
    });

    // #1398: the subscription reset path relies on this reference
    // being persisted on the transaction row — otherwise
    // StripeWebhookSupportService#hasSubscriptionCreditGrant can
    // never find a match and a replayed invoice.paid double-resets credits.
    it('persists a referenceId/referenceType on the reset transaction when options are passed', async () => {
      const service = buildService();

      await service.resetOrganizationCredits(
        'org_1',
        500_000,
        'yearly',
        'yearly subscription billing period reset',
        {
          referenceId: 'stripe-invoice:in_123',
          referenceType: 'stripe-invoice:subscription-grant',
        },
      );

      expect(
        creditTransactionsService.createTransactionEntry,
      ).toHaveBeenCalledWith(
        'org_1',
        expect.anything(),
        500_000,
        100,
        500_000,
        'yearly',
        'yearly subscription billing period reset',
        undefined,
        txClient,
        {
          billingAccountId: 'ba_1',
          metadata: { retainedGrants: [] },
          referenceId: 'stripe-invoice:in_123',
          referenceType: 'stripe-invoice:subscription-grant',
        },
      );
    });
  });

  describe('credit availability', () => {
    it('reads the wallet on the transaction the caller has open', async () => {
      billingAccountsService.resolveForOrganization.mockImplementation(
        async (_organizationId: string, client?: PrismaTransactionClient) => {
          if (client !== txClient) {
            throw new Error('No free connection outside the transaction');
          }
          return { id: 'ba_1' };
        },
      );

      await expect(
        buildService().checkOrganizationCreditsAvailable('org_1', 30, txClient),
      ).resolves.toBe(true);
    });

    it('never refuses a zero-cost check', async () => {
      const service = buildService();
      billingAccountsService.resolveForOrganization.mockResolvedValueOnce({
        id: 'ba_1',
      });
      creditBalanceService.getOrCreateBalance.mockResolvedValueOnce({});
      creditBalanceService.toSnapshot.mockReturnValueOnce({ available: 0 });

      await expect(
        service.checkOrganizationCreditsAvailable('org_1', 0),
      ).resolves.toBe(true);
    });
  });

  describe('wallet balance events', () => {
    const reserveInput = {
      actorUserId: 'user_1',
      amount: 64,
      description: 'Video',
      idempotencyKey: 'reserve-1',
      organizationId: 'org_1',
      source: ActivitySource.VIDEO_GENERATION,
      workloadId: 'ingredient_1',
      workloadType: 'media-generation',
    };

    it('returns only this run’s active model holds, leaving settled work and other tools untouched', async () => {
      const rows = [
        {
          id: 'active',
          organizationId: 'org_1',
          workloadId: 'run',
          workloadType: 'agent-llm-round',
          status: 'RESERVED',
          isDeleted: false,
        },
      ];
      for (const change of [
        { workloadType: 'tool' },
        { status: 'SETTLED' },
        { workloadId: 'another' },
        { organizationId: 'org_2' },
      ]) {
        rows.push({ ...rows[0], ...change, id: 'unrelated' });
      }
      const tx = {
        creditReservation: {
          findMany: async ({
            where,
          }: {
            where: Record<string, string | boolean>;
          }) =>
            rows.filter((row) =>
              Object.entries(where).every(
                ([key, value]) => row[key as keyof typeof row] === value,
              ),
            ),
        },
      };
      let held = 1;
      creditReservationService.releaseInTransaction.mockImplementation(
        async ({ reservationId }, client) => {
          if (reservationId !== 'active' || client !== tx)
            throw new Error('unrelated release');
          held--;
          return { available: 4900 - held };
        },
      );
      creditBalanceService.getOrCreateBalance.mockImplementation(async () => ({
        balance: 4900,
        heldAmount: held,
      }));
      const publish = await buildService().releaseAgentRoundHolds(
        tx as never,
        'org_1',
        'run',
      );
      expect(held).toBe(0);
      expect(websocketService.emit).not.toHaveBeenCalled();
      await publish?.();
      expect(websocketService.emit).toHaveBeenCalledWith(
        '/credits/org_1',
        { balance: 4900 },
        { brandId: null, organizationId: 'org_1' },
      );
    });

    it('publishes the reply balance only after the debit and the message commit', async () => {
      const events: string[] = [];
      Object.assign(creditReservationService, {
        runSerializable: async (
          _name: string,
          work: (tx: PrismaTransactionClient) => Promise<number>,
        ) => {
          const balance = await work(txClient);
          events.push('committed');
          return balance;
        },
        settleInTransaction: async (
          _input: unknown,
          tx: PrismaTransactionClient,
        ) => {
          expect(tx).toBe(txClient);
          events.push('debited');
          return { available: 9.5 };
        },
      });
      websocketService.emit.mockImplementationOnce(async () =>
        events.push('published'),
      );
      await buildService().settleReservation(
        {
          organizationId: 'org_1',
          actorUserId: 'user',
          reservationId: 'round',
          description: 'Final reply',
          actualAmount: 0.5,
        },
        {
          lockRun: async () => {
            events.push('locked');
          },
          write: async (tx, balance) => {
            expect(tx).toBe(txClient);
            events.push(`saved ${balance}`);
          },
        },
      );
      expect(events).toEqual([
        'locked',
        'debited',
        'saved 9.5',
        'committed',
        'published',
      ]);
    });

    it('publishes the spendable balance once a hold lowers it', async () => {
      const service = buildService();
      creditReservationService.reserve.mockResolvedValueOnce({ id: 'res_1' });
      creditBalanceService.getOrCreateBalance.mockResolvedValueOnce({
        balance: 100,
        billingAccountId: 'ba_1',
        heldAmount: 64,
        id: 'bal_1',
        organizationId: 'org_1',
        version: 2,
      });

      await service.reserveCredits(reserveInput);

      expect(websocketService.emit).toHaveBeenCalledWith(
        '/credits/org_1',
        {
          balance: 36,
        },
        { brandId: null, organizationId: 'org_1' },
      );
      expect(
        creditReservationService.reserve.mock.invocationCallOrder[0],
      ).toBeLessThan(websocketService.emit.mock.invocationCallOrder[0]);
    });

    it('publishes the settled snapshot balance', async () => {
      const service = buildService();
      creditReservationService.settle.mockResolvedValueOnce({
        available: 36,
        held: 0,
        settled: 36,
      });

      await service.settleReservation({
        actualAmount: 64,
        organizationId: 'org_1',
        reservationId: 'res_1',
      } as Parameters<CreditsUtilsService['settleReservation']>[0]);

      expect(websocketService.emit).toHaveBeenCalledWith(
        '/credits/org_1',
        {
          balance: 36,
        },
        { brandId: null, organizationId: 'org_1' },
      );
    });

    it('publishes the refunded balance when a hold is released', async () => {
      const service = buildService();
      creditReservationService.release.mockResolvedValueOnce({
        available: 100,
        held: 0,
        settled: 100,
      });

      await service.releaseReservation({
        organizationId: 'org_1',
        reservationId: 'res_1',
      } as Parameters<CreditsUtilsService['releaseReservation']>[0]);

      expect(websocketService.emit).toHaveBeenCalledWith(
        '/credits/org_1',
        {
          balance: 100,
        },
        { brandId: null, organizationId: 'org_1' },
      );
    });

    it('never fails billing when the balance event cannot be published', async () => {
      const service = buildService();
      creditReservationService.release.mockResolvedValueOnce({
        available: 100,
        held: 0,
        settled: 100,
      });
      websocketService.emit.mockRejectedValueOnce(new Error('redis down'));

      await expect(
        service.releaseReservation({
          organizationId: 'org_1',
          reservationId: 'res_1',
        } as Parameters<CreditsUtilsService['releaseReservation']>[0]),
      ).resolves.toMatchObject({ available: 100 });
      expect(loggerService.warn).toHaveBeenCalled();
    });
  });

  it('returns the requesting organization for a shared billing wallet', async () => {
    const service = buildService();
    creditBalanceService.getOrCreateBalance.mockResolvedValueOnce({
      balance: 100,
      billingAccountId: 'ba_1',
      heldAmount: 0,
      id: 'bal_1',
      organizationId: 'org_wallet_owner',
      version: 1,
    });

    await expect(service.getWalletSnapshot('org_requesting')).resolves.toEqual(
      expect.objectContaining({ organizationId: 'org_requesting' }),
    );
  });

  it('propagates billing-account resolution failures without creating a local wallet', async () => {
    const service = buildService();
    billingAccountsService.resolveForOrganization.mockRejectedValue(
      new Error('ambiguous billing account'),
    );

    await expect(service.getWalletSnapshot('org_1')).rejects.toThrow(
      'ambiguous billing account',
    );
    expect(creditBalanceService.getOrCreateBalance).not.toHaveBeenCalled();
  });

  it.each<{
    operation: string;
    run: (service: CreditsUtilsService) => Promise<void>;
  }>([
    {
      operation: 'credits.deduct',
      run: (service) =>
        service.deductCreditsFromOrganization('org_1', 'user_1', 5, 'Image'),
    },
    {
      operation: 'credits.add',
      run: (service) =>
        service.addOrganizationCreditsWithExpiration(
          'org_1',
          5,
          'top-up',
          'Top-up',
          new Date('2027-01-01'),
        ),
    },
    {
      operation: 'credits.refund',
      run: (service) =>
        service.refundOrganizationCredits(
          'org_1',
          5,
          'refund',
          'Refund',
          new Date('2027-01-01'),
        ),
    },
    {
      operation: 'credits.reset',
      run: (service) =>
        service.resetOrganizationCredits('org_1', 5, 'renewal', 'Renewal'),
    },
  ])(
    'reports an aborted $operation transaction by name',
    async ({ operation, run }) => {
      const failure = Object.assign(new Error('Foreign key failed'), {
        code: 'P2003',
      });
      const errors: string[] = [];
      const transactions = new TransactionUtil(
        asPrismaService({ $transaction: () => Promise.reject(failure) }),
        createMockLogger({ error: (message: string) => errors.push(message) }),
      );

      await expect(run(buildService(transactions))).rejects.toBe(failure);

      expect(errors).toEqual([
        `Transaction aborted: ${operation} (foreign_key)`,
      ]);
    },
  );
});
