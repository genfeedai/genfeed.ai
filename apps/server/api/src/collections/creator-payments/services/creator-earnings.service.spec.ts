import { CreatorEarningsService } from '@api/collections/creator-payments/services/creator-earnings.service';
import {
  CreditTransactionCategory,
  CreditTransferKind,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const payment = (brandId: string, amount: number) => ({
  amount,
  brandId,
  category: CreditTransactionCategory.TRANSFER_IN,
  createdAt: new Date('2026-12-10T10:00:00.000Z'),
  description: `Tip to ${brandId}`,
  metadata: null,
  referenceId: `${brandId}-${amount}`,
  source: CreditTransferKind.TIP,
});
const LEDGER = [payment('brand-a', 30), payment('brand-b', 12)];

type LedgerArgs = { where: Prisma.CreditTransactionWhereInput };

/** The payments a ledger filter keeps, by category and by brand. */
function kept({ where }: LedgerArgs) {
  const limit = JSON.stringify(where.AND ?? null);
  return LEDGER.filter(
    (row) =>
      row.category === where.category &&
      (where.AND === undefined || limit.includes(`"${row.brandId}"`)),
  );
}
const total = (args: LedgerArgs) =>
  kept(args).reduce((sum, row) => sum + row.amount, 0);

describe('CreatorEarningsService', () => {
  const service = new CreatorEarningsService(
    asPrismaService({
      article: { findMany: async () => [] },
      creditBalance: { findFirst: async () => ({ earnedBalance: 42 }) },
      creditTransaction: {
        aggregate: async (args: LedgerArgs) => ({
          _sum: { amount: total(args) },
        }),
        findMany: async (args: LedgerArgs) => kept(args),
        groupBy: async (args: LedgerArgs) => [
          {
            _count: { _all: kept(args).length },
            _sum: { amount: total(args) },
            source: CreditTransferKind.TIP,
          },
        ],
      },
    }),
  );
  const now = new Date('2026-12-20T10:00:00.000Z');

  it("adds up only the member's brands and leaves the shared wallet out", async () => {
    const earnings = await runWithBrandLimit(['brand-a'], () =>
      service.getEarnings('org-1', now),
    );

    expect(earnings).toMatchObject({
      earnedBalance: null,
      thisMonth: 30,
      totalEarned: 30,
    });
    expect(earnings.received.map((row) => row.description)).toEqual([
      'Tip to brand-a',
    ]);
    expect(earnings.bySource).toContainEqual({
      count: 1,
      kind: CreditTransferKind.TIP,
      netAmount: 30,
    });
  });

  it('adds up every brand for somebody who sees them all', async () => {
    await expect(service.getEarnings('org-1', now)).resolves.toMatchObject({
      earnedBalance: 42,
      thisMonth: 42,
      totalEarned: 42,
    });
  });
});
