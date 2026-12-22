import type { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import type { PrismaTransactionClient } from '@api/helpers/utils/transaction/transaction.util';
import { CreditTransactionCategory } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('CreditTransactionsService.getLatestPaidGrantCredits', () => {
  const creditTransactionFindFirst = vi.fn();
  const organizationFindFirst = vi.fn();
  const billingAccountFindFirst = vi.fn();
  const linkFindMany = vi.fn();
  const prisma = {
    billingAccount: { findFirst: billingAccountFindFirst },
    billingAccountOrganization: { findMany: linkFindMany },
    creditTransaction: { findFirst: creditTransactionFindFirst },
    organization: { findFirst: organizationFindFirst },
  };

  function buildService(): CreditTransactionsService {
    return new CreditTransactionsService(
      asPrismaService(prisma),
      createMockLogger(),
      {} as CreditBalanceService,
      { invalidate: vi.fn() } as unknown as CacheInvalidationService,
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    creditTransactionFindFirst.mockResolvedValue({ amount: 10_000 });
    linkFindMany.mockResolvedValue([]);
  });

  it('takes the newer of the own and billing account paid grants', async () => {
    organizationFindFirst.mockResolvedValue({ billingAccountId: 'ba_1' });
    billingAccountFindFirst.mockResolvedValue({ id: 'ba_1', isDeleted: false });
    creditTransactionFindFirst.mockImplementation(
      async ({ where }: { where: { billingAccountId?: string } }) =>
        where.billingAccountId === 'ba_1'
          ? { amount: 10_000, createdAt: new Date('2026-12-02T00:00:00.000Z') }
          : { amount: 500, createdAt: new Date('2026-12-01T00:00:00.000Z') },
    );

    await expect(
      buildService().getLatestPaidGrantCredits('org_b'),
    ).resolves.toBe(10_000);

    expect(
      creditTransactionFindFirst.mock.calls.map(([query]) => query.where),
    ).toEqual([
      expect.objectContaining({ isDeleted: false, organizationId: 'org_b' }),
      expect.objectContaining({ billingAccountId: 'ba_1', isDeleted: false }),
    ]);
  });

  it("falls back to the organization's own grants without a billing account", async () => {
    organizationFindFirst.mockResolvedValue({ billingAccountId: null });

    await buildService().getLatestPaidGrantCredits('org_a');

    expect(creditTransactionFindFirst).toHaveBeenCalledOnce();
    expect(creditTransactionFindFirst.mock.calls[0][0].where).toMatchObject({
      category: { in: ['add', 'reset'] },
      organizationId: 'org_a',
    });
  });

  it('reads the wallet through the client it is given', async () => {
    const tx = {
      billingAccountOrganization: { findMany: async () => [] },
      creditTransaction: {
        findFirst: async () => ({ amount: 250, createdAt: new Date() }),
      },
      organization: { findFirst: async () => ({ billingAccountId: null }) },
    } as unknown as PrismaTransactionClient;
    organizationFindFirst.mockResolvedValue({ billingAccountId: null });

    await expect(
      buildService().getLatestPaidGrantCredits('org_a', tx),
    ).resolves.toBe(250);
  });

  it('returns null when nothing was ever paid', async () => {
    organizationFindFirst.mockResolvedValue({ billingAccountId: null });
    creditTransactionFindFirst.mockResolvedValue(null);

    await expect(
      buildService().getLatestPaidGrantCredits('org_a'),
    ).resolves.toBeNull();
  });
});

describe('CreditTransactionsService.getLastPurchaseBaseline', () => {
  it('measures use against a subscription payment, which is a reset row', async () => {
    const payment = {
      amount: 1_000,
      category: CreditTransactionCategory.RESET,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
    };
    const service = new CreditTransactionsService(
      asPrismaService({
        creditTransaction: {
          findFirst: async ({
            where,
          }: {
            where: { category: string | { in: string[] } };
          }) => {
            const categories =
              typeof where.category === 'string'
                ? [where.category]
                : where.category.in;
            return categories.includes(payment.category) ? payment : null;
          },
        },
      }),
      createMockLogger(),
      {
        getOrCreateBalance: async () => ({ balance: 250 }),
      } as unknown as CreditBalanceService,
      { invalidate: vi.fn() } as unknown as CacheInvalidationService,
    );

    await expect(service.getLastPurchaseBaseline('org_a')).resolves.toEqual({
      currentBalance: 250,
      lastPurchaseAt: payment.createdAt,
      lastPurchaseCredits: 1_000,
      usedPercent: 75,
      usedSinceLastPurchase: 750,
    });
  });
});
