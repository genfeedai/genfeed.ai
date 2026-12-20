import type { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import type { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { CreditPaymentReversalService } from '@api/collections/credits/services/credit-payment-reversal.service';
import type { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import type { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import {
  ActivitySource,
  CreditTransactionCategory,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ORGANIZATION = 'org_1';
const SESSION = 'cs_1';
const EXPIRES_AT = '2999-01-01T00:00:00.000Z';

type LedgerRow = {
  amount: number;
  billingAccountId: string;
  category: CreditTransactionCategory;
  id: string;
  metadata: Record<string, unknown>;
  organizationId: string;
  referenceId: string;
  referenceType: string;
  source: string;
};

type LedgerWhere = {
  category?: CreditTransactionCategory | { in: CreditTransactionCategory[] };
  organizationId: string;
  referenceId?: string;
};

describe('CreditPaymentReversalService', () => {
  let ledger: LedgerRow[];
  let wallet: { balance: number; held: number };
  let service: CreditPaymentReversalService;

  const matching = (where: LedgerWhere) =>
    ledger.filter(
      (row) =>
        row.organizationId === where.organizationId &&
        (!where.referenceId || row.referenceId === where.referenceId) &&
        (!where.category ||
          (typeof where.category === 'object'
            ? where.category.in.includes(row.category)
            : row.category === where.category)),
    );

  const snapshot = () => ({
    available: wallet.balance - wallet.held,
    billingAccountId: 'ba_1',
    earned: 0,
    held: wallet.held,
    id: 'bal_1',
    organizationId: ORGANIZATION,
    settled: wallet.balance,
    version: 1,
  });

  const refund = (adjustedGrossMinor: number) =>
    service.withdraw({
      adjustedGrossMinor,
      adjustmentId: 'adj_1',
      checkoutSessionId: SESSION,
      originalGrossMinor: 10_000,
    });

  beforeEach(() => {
    vi.stubEnv('GENFEED_CLOUD', '1');
    wallet = { balance: 1000, held: 0 };
    ledger = [
      {
        amount: 1000,
        billingAccountId: 'ba_1',
        category: CreditTransactionCategory.ADD,
        id: 'grant_1',
        metadata: { expiresAt: EXPIRES_AT },
        organizationId: ORGANIZATION,
        referenceId: SESSION,
        referenceType: 'stripe-checkout-session:payg',
        source: ActivitySource.PAY_AS_YOU_GO,
      },
    ];
    const prisma = asPrismaService({
      billingRevenueEvent: {
        findFirst: vi.fn(async (args: { where: { stripeObjectId: string } }) =>
          args.where.stripeObjectId === SESSION
            ? { organizationId: ORGANIZATION }
            : null,
        ),
      },
      creditTransaction: {
        findFirst: vi.fn(
          async (args: { where: LedgerWhere }) =>
            matching(args.where)[0] ?? null,
        ),
        findMany: vi.fn(async (args: { where: LedgerWhere }) =>
          matching(args.where),
        ),
        groupBy: vi.fn(async (args: { where: LedgerWhere }) => {
          const sums = new Map<string, number>();
          for (const { amount, referenceType } of matching(args.where)) {
            sums.set(referenceType, (sums.get(referenceType) ?? 0) + amount);
          }
          return [...sums].map(([referenceType, amount]) => ({
            _sum: { amount },
            referenceType,
          }));
        }),
      },
      organization: { findFirst: vi.fn().mockResolvedValue(null) },
    });
    service = new CreditPaymentReversalService(
      prisma,
      {
        resolveForOrganization: async () => ({ id: 'ba_1' }),
      } as unknown as BillingAccountsService,
      {
        applyDelta: async (_: string, input: { balanceDelta: number }) => {
          wallet.balance += input.balanceDelta;
          return snapshot();
        },
        getOrCreateBalance: async () => ({}),
        toSnapshot: snapshot,
      } as unknown as CreditBalanceService,
      {
        createTransactionEntry: async (
          organizationId: string,
          category: CreditTransactionCategory,
          amount: number,
          _before: number,
          _after: number,
          source: string,
          _description: string,
          expiresAt: Date | undefined,
          _tx: unknown,
          reference: { referenceId: string; referenceType: string },
        ) => {
          ledger.push({
            amount,
            billingAccountId: 'ba_1',
            category,
            id: `move_${ledger.length}`,
            metadata: { expiresAt: expiresAt?.toISOString() },
            organizationId,
            referenceId: reference.referenceId,
            referenceType: reference.referenceType,
            source,
          });
        },
      } as unknown as CreditTransactionsService,
      {
        runInTransaction: (work: (tx: unknown) => unknown) => work(prisma),
      } as unknown as TransactionUtil,
      {
        emit: vi.fn().mockResolvedValue(undefined),
      } as unknown as NotificationsPublisherService,
      {
        invalidateForOrganization: vi.fn().mockResolvedValue(undefined),
      } as unknown as AccessBootstrapCacheService,
      createMockLogger(),
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('takes back the whole pack when nothing was spent', async () => {
    await refund(10_000);
    expect(wallet.balance).toBe(0);
  });

  it('takes back the refunded share, and a repeated event nothing more', async () => {
    await refund(2500);
    expect(wallet.balance).toBe(750);
    await refund(2500);
    expect(wallet.balance).toBe(750);
    await refund(10_000);
    expect(wallet.balance).toBe(0);
  });

  it('leaves credits that running work holds', async () => {
    wallet = { balance: 600, held: 200 };
    await refund(10_000);
    expect(wallet).toEqual({ balance: 200, held: 200 });
  });

  it('returns what a dispute took once, and does not take it again', async () => {
    const dispute = { adjustmentId: 'adj_1', checkoutSessionId: SESSION };
    wallet.balance = 400;
    await refund(10_000);
    expect(wallet.balance).toBe(0);
    await service.restore(dispute);
    await service.restore(dispute);
    expect(wallet.balance).toBe(400);
    await refund(10_000);
    expect(wallet.balance).toBe(400);
  });

  it('takes nothing for a dispute whose win is delivered before its opening', async () => {
    await service.restore({
      adjustmentId: 'adj_1',
      checkoutSessionId: SESSION,
    });
    await refund(10_000);
    expect(wallet.balance).toBe(1000);
  });

  it('does nothing for a payment with no recorded revenue', async () => {
    await service.withdraw({
      adjustedGrossMinor: 10_000,
      adjustmentId: 'adj_2',
      checkoutSessionId: 'cs_other',
      originalGrossMinor: 10_000,
    });
    expect(wallet.balance).toBe(1000);
  });
});
