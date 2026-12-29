type Row = Record<string, unknown>;

/** One row against a flat Prisma filter: equality, and `{ in: [...] }`. */
export function isRowInFilter(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, expected]) =>
    expected && typeof expected === 'object' && 'in' in expected
      ? (expected as { in: unknown[] }).in.includes(row[key])
      : row[key] === expected,
  );
}

/**
 * A `findOne` over one row that answers on its brand alone, for specs whose
 * fixtures leave the other columns out.
 */
export function brandLimitedLookup<TRow extends Row>(row: TRow) {
  return async ({ brandId }: Row): Promise<TRow | null> =>
    brandId === undefined || isRowInFilter(row, { brandId }) ? row : null;
}
