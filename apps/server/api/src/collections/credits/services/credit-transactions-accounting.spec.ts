import type { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { runWithStrategyBudgetAttribution } from '@api/collections/credits/services/strategy-budget-attribution.context';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { CreditTransactionCategory, Platform } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

it('acknowledges a concurrent BYOK replay after the unique key wins elsewhere', async () => {
  const row = {
    id: 'existing',
    organizationId: 'org',
    category: 'byok-usage',
    amount: 3,
    balanceAfter: 10,
  };
  const prisma = {
    creditTransaction: {
      findFirst: vi.fn().mockResolvedValueOnce(null).mockResolvedValue(row),
      create: vi.fn().mockRejectedValue({ code: 'P2002' }),
    },
  };
  const database = {
    ...prisma,
    $transaction: vi.fn(
      async (callback: (client: typeof prisma) => Promise<unknown>) =>
        callback(prisma),
    ),
  };
  const service = new CreditTransactionsService(
    asPrismaService(database),
    createMockLogger(),
    {} as CreditBalanceService,
    { invalidate: vi.fn() } as unknown as CacheInvalidationService,
  );
  const result = await service.createTransactionEntry(
    'org',
    CreditTransactionCategory.BYOK_USAGE,
    3,
    10,
    10,
    'source',
    'usage',
    undefined,
    undefined,
    { idempotencyKey: 'byok:org:job' },
  );
  expect(result.id).toBe('existing');
  expect(prisma.creditTransaction.findFirst).toHaveBeenLastCalledWith({
    where: {
      organizationId: 'org',
      isDeleted: false,
      idempotencyKey: 'byok:org:job',
      category: 'byok-usage',
    },
  });
});

function ledgerClient() {
  return {
    activity: {
      create: vi.fn().mockResolvedValue({}),
      findFirst: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({}),
    },
    brand: { findFirst: vi.fn().mockResolvedValue(null) },
    creditTransaction: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'ledger-1',
        ...data,
      })),
    },
  };
}

function buildService(prisma: unknown, balance = { balance: 100 }) {
  return new CreditTransactionsService(
    prisma as PrismaService,
    createMockLogger(),
    {
      getOrCreateBalance: vi.fn().mockResolvedValue(balance),
    } as unknown as CreditBalanceService,
    { invalidate: vi.fn() } as unknown as CacheInvalidationService,
  );
}

describe('ledger brand attribution', () => {
  it('does not attach a foreign or missing reservation to a new charge', async () => {
    const tx = {
      ...ledgerClient(),
      creditReservation: { findFirst: vi.fn(async () => null) },
    };
    await expect(
      buildService({}).createTransactionEntry(
        'org',
        CreditTransactionCategory.DEDUCT,
        5,
        100,
        95,
        'script',
        'Settlement',
        undefined,
        tx as unknown as Prisma.TransactionClient,
        { reservationId: 'foreign-hold' },
      ),
    ).rejects.toThrow('outside the organization');
    expect(tx.creditTransaction.create).not.toHaveBeenCalled();
  });
  it('writes server strategy allocation and inherits an exact hold at settlement without trusting options metadata', async () => {
    const tx = {
      ...ledgerClient(),
      agentStrategy: {
        findFirst: vi.fn(async () => ({
          id: 'strategy-a',
          platforms: [Platform.TWITTER],
        })),
      },
      creditReservation: {
        findFirst: vi.fn(async () => ({
          organizationId: 'org',
          brandId: 'brand-1',
          metadata: {
            strategyBudgetAttribution: {
              version: 1,
              organizationId: 'org',
              brandId: 'brand-1',
              strategyId: 'original',
              platform: Platform.TWITTER,
              format: 'image',
            },
          },
        })),
      },
    };
    await runWithStrategyBudgetAttribution(
      tx as unknown as Prisma.TransactionClient,
      {
        version: 1,
        organizationId: 'org',
        brandId: 'brand-1',
        strategyId: 'strategy-a',
        platform: Platform.TWITTER,
        format: 'text',
      },
      async () => {
        await buildService({}).createTransactionEntry(
          'org',
          CreditTransactionCategory.DEDUCT,
          5,
          100,
          95,
          'script',
          'Quality',
          undefined,
          tx as unknown as Prisma.TransactionClient,
          {
            brandId: 'brand-1',
            reservationId: 'hold-a',
            metadata: { strategyBudgetAttribution: { forged: true } },
          },
        );
      },
    );
    expect(tx.creditTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        metadata: expect.objectContaining({
          strategyBudgetAttribution: expect.objectContaining({
            strategyId: 'original',
            format: 'image',
          }),
        }),
      }),
    });
    expect(tx.creditReservation.findFirst).toHaveBeenCalledWith({
      where: { id: 'hold-a', organizationId: 'org', isDeleted: false },
      select: { organizationId: true, brandId: true, metadata: true },
    });
  });
  it('persists the brand on the ledger row', async () => {
    const tx = ledgerClient();
    await buildService({}).createTransactionEntry(
      'org',
      CreditTransactionCategory.DEDUCT,
      5,
      100,
      95,
      'image-generation',
      'Image',
      undefined,
      tx as never,
      { brandId: 'brand-1' },
    );

    expect(tx.creditTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        brandId: 'brand-1',
        category: 'deduct',
        organizationId: 'org',
      }),
    });
  });

  it('writes no brand for org-level spend', async () => {
    const tx = ledgerClient();
    await buildService({}).createTransactionEntry(
      'org',
      CreditTransactionCategory.DEDUCT,
      5,
      100,
      95,
      'script',
      'Org level',
      undefined,
      tx as never,
      { brandId: null },
    );

    const [{ data }] = tx.creditTransaction.create.mock.calls[0];
    expect(data).not.toHaveProperty('brandId');
  });

  it('aggregates usage in the database, netting refunds and excluding referral reversals', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([{ amount: 6, day: today }])
      .mockResolvedValueOnce([
        { amount: 6, amount7Days: 6, count: 2, source: 'image' },
        { amount: 1, amount7Days: 0, count: 1, source: null },
      ]);
    const findMany = vi.fn();
    const service = buildService({
      $queryRaw: queryRaw,
      creditTransaction: { findMany },
    });

    const metrics = await service.getUsageMetrics('org');

    expect(findMany).not.toHaveBeenCalled();
    expect(metrics.usage7Days).toBe(6);
    expect(metrics.usage30Days).toBe(7);
    expect(metrics.breakdown).toEqual([
      { amount: 6, count: 2, source: 'image' },
      { amount: 1, count: 1, source: 'Unknown' },
    ]);
    expect(metrics.dailySeries.at(-1)).toEqual({ amount: 6, date: today });
    for (const [query] of queryRaw.mock.calls) {
      expect(query.values).toContain('org');
      expect(query.values).toContain('deduct');
      expect(query.values).toContain('refund');
      expect(query.values).toContain('referral-reward-reversal');
      expect(query.sql).toContain('"isDeleted" = false');
    }
  });

  it('reads the balance alone without touching the ledger', async () => {
    const queryRaw = vi.fn();
    const findMany = vi.fn();
    const service = buildService({
      $queryRaw: queryRaw,
      creditTransaction: { findMany },
    });

    await expect(service.getBalanceMetrics('org')).resolves.toEqual({
      currentBalance: 100,
    });
    expect(queryRaw).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
  });

  it('matches a brand filter on the column or legacy metadata', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const service = buildService({ creditTransaction: { findMany } });

    await service.getOrganizationTransactions('org', 10, 0, {
      brandId: 'brand-1',
    });

    const [{ where }] = findMany.mock.calls[0];
    expect(where.OR).toEqual([
      { brandId: 'brand-1' },
      { metadata: { equals: 'brand-1', path: ['brandId'] } },
    ]);
  });
});
