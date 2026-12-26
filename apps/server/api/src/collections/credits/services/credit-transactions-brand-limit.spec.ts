/**
 * The credit ledger is exempt from the automatic brand limit, so its list adds
 * the filter itself. What the filter matches is checked on PostgreSQL in
 * `brand-limit-statements.postgres.spec.ts`.
 */

import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { Prisma } from '@genfeedai/prisma';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';

function createList(filters?: { brandId?: string }) {
  const wheres: Array<Record<string, unknown>> = [];
  const service = new CreditTransactionsService(
    {
      creditTransaction: {
        findMany: async ({ where }: { where: Record<string, unknown> }) => {
          wheres.push(where);
          return [];
        },
      },
    } as never,
    { error: vi.fn() } as never,
    {} as never,
    {} as never,
  );
  return {
    list: () => service.getOrganizationTransactions('org-1', 50, 0, filters),
    wheres,
  };
}

const BRAND_LIMIT = [
  {
    OR: [
      { brandId: { in: ['brand-a'] } },
      {
        brandId: null,
        OR: [
          { metadata: { equals: Prisma.AnyNull, path: ['brandId'] } },
          { metadata: { equals: '', path: ['brandId'] } },
          { metadata: { equals: 'brand-a', path: ['brandId'] } },
        ],
      },
    ],
  },
];

describe('credit transactions of a caller limited to some brands', () => {
  it('keeps the list to those brands and rows without one', async () => {
    const { list, wheres } = createList();

    await runWithBrandLimit(['brand-a'], list);

    expect(wheres[0]).toMatchObject({
      AND: BRAND_LIMIT,
      organizationId: 'org-1',
    });
  });

  it('keeps the limit beside a requested brand', async () => {
    const { list, wheres } = createList({ brandId: 'brand-b' });

    await runWithBrandLimit(['brand-a'], list);

    expect(wheres[0]).toMatchObject({
      AND: BRAND_LIMIT,
      OR: expect.arrayContaining([{ brandId: 'brand-b' }]),
    });
  });

  it('lists every brand for everybody else', async () => {
    const { list, wheres } = createList();

    await list();

    expect(wheres[0]).toEqual({ isDeleted: false, organizationId: 'org-1' });
  });
});
