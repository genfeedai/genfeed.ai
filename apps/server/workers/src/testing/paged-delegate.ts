import { vi } from 'vitest';

type PageArgs = {
  by?: string[];
  take?: number;
  where?: Record<string, unknown>;
};

/**
 * A Prisma delegate stand-in that applies `where.<key>.gt` and `take` the way
 * the database does, and records how many rows each query returned.
 */
export function pagedDelegate<TRow extends Record<string, unknown>>(
  rows: TRow[],
  key: keyof TRow & string,
) {
  const pageSizes: number[] = [];
  const read = (source: TRow[], args: PageArgs) => {
    const after = (args.where?.[key] as { gt?: string } | undefined)?.gt;
    const page = [...source]
      .sort((left, right) =>
        String(left[key]).localeCompare(String(right[key])),
      )
      .filter((row) => after === undefined || String(row[key]) > after)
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
