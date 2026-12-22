/** Rows a tenant-wide sweep reads per query. */
export const SWEEP_PAGE_SIZE = 100;

/** The cursor of the page that follows `page`; undefined after the last one. */
export function nextSweepCursor<TRow>(
  page: TRow[],
  keyOf: (row: TRow) => string,
): string | undefined {
  const last = page.at(-1);
  return last && page.length === SWEEP_PAGE_SIZE ? keyOf(last) : undefined;
}

/**
 * Reads a tenant-wide sweep in keyset pages, so no single query grows with the
 * number of tenants. `readPage` must order ascending by the `keyOf` column,
 * return rows after `after`, and take `SWEEP_PAGE_SIZE`.
 */
export async function* readSweepPages<TRow>(
  readPage: (after: string | undefined) => PromiseLike<TRow[]>,
  keyOf: (row: TRow) => string,
): AsyncGenerator<TRow[]> {
  let after: string | undefined;
  do {
    const page = await readPage(after);
    yield page;
    after = nextSweepCursor(page, keyOf);
  } while (after !== undefined);
}
