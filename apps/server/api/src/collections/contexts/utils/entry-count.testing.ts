import type { Row } from '@api/shared/testing/in-memory-tables';
import type { Prisma } from '@genfeedai/prisma';

type Library = { data: Row; id: string; organizationId: string } | null;
type LibraryClient = {
  contextBase: {
    findFirst: (args: Row) => Promise<Library>;
    update: (args: Row) => Promise<Row>;
  };
};

/**
 * The one raw statement that changes a knowledge library: more or fewer entries
 * in its count. Written through `client`, so a transaction can take it back.
 */
export const executeEntryCount =
  (client: unknown) =>
  ({ sql, values }: Prisma.Sql): Promise<number> => {
    const { contextBase } = client as LibraryClient;
    const change = Number(values.find((value) => typeof value === 'number'));
    const sign = sql.includes('::int - ') ? -1 : 1;
    // The added count comes before the id and organization; the removed one too.
    const names = values.filter((value) => typeof value === 'string');
    const [id, organizationId] = sign === 1 ? names : [...names].reverse();
    if (!sql.includes("ARRAY['entryCount']"))
      throw new Error(`Unexpected statement ${sql}`);
    const where = { id, isDeleted: false, organizationId };
    return contextBase.findFirst({ where }).then((library) => {
      if (!library) return 0;
      const count = Number(library.data.entryCount ?? 0) + sign * change;
      const data = { ...library.data, entryCount: Math.max(0, count) };
      return contextBase.update({ data: { data }, where }).then(() => 1);
    });
  };
