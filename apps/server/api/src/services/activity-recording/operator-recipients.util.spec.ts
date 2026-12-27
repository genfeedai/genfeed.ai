import { asPrismaService } from '@libs/prisma/prisma.mock';
import { listOperatorRecipients } from './operator-recipients.util';

it('includes every active platform superadmin across pages, regardless of workspace', async () => {
  const rows = Array.from({ length: 105 }, (_, index) => ({
    id: String(index),
  }));
  const prisma = asPrismaService({
    user: {
      findMany: async ({
        cursor,
        take,
        where,
        skip,
      }: {
        cursor?: { id: string };
        take: number;
        where: unknown;
        skip?: number;
      }) => {
        expect(where).toEqual({ isDeleted: false, platformRole: 'SUPERADMIN' });
        const start = cursor ? Number(cursor.id) + (skip ?? 0) : 0;
        return rows.slice(start, start + take);
      },
    },
  });
  expect(await listOperatorRecipients(prisma)).toEqual(rows);
});
