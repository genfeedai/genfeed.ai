import { vi } from 'vitest';

type PageArgs = {
  by?: string[];
  take?: number;
  where?: Record<string, unknown>;
};

/**
 * A Prisma delegate stand-in that applies `where.<key>.gt` / `.lte`, `in` lists
 * on the fields its rows have, and `take` the way the database does, and records
 * how many rows each query returned.
 */
export function pagedDelegate<TRow extends Record<string, unknown>>(
  rows: TRow[],
  key: keyof TRow & string,
) {
  const pageSizes: number[] = [];
  const read = (source: TRow[], args: PageArgs) => {
    const range = args.where?.[key] as
      | { gt?: string; lte?: string }
      | undefined;
    const lists = Object.entries(args.where ?? {}).flatMap(
      ([field, filter]) => {
        const values = (filter as { in?: unknown[] } | undefined)?.in;
        return values ? [{ field, values }] : [];
      },
    );
    const page = [...source]
      .sort((left, right) =>
        String(left[key]).localeCompare(String(right[key])),
      )
      .filter(
        (row) =>
          (range?.gt === undefined || String(row[key]) > range.gt) &&
          (range?.lte === undefined || String(row[key]) <= range.lte) &&
          lists.every(
            ({ field, values }) =>
              !(field in row) || values.includes(row[field]),
          ),
      )
      .slice(0, args.take);
    pageSizes.push(page.length);
    return Promise.resolve(page);
  };
  return {
    findMany: vi.fn((args: PageArgs) => read(rows, args)),
    groupBy: vi.fn((args: PageArgs) =>
      read([...new Map(rows.map((row) => [row[key], row])).values()], args),
    ),
    pageSizes,
  };
}
