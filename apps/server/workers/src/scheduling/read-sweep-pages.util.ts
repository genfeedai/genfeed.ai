/** Rows a tenant-wide sweep reads per query. */
export const SWEEP_PAGE_SIZE = 100;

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
  while (true) {
    const page = await readPage(after);
    yield page;
    const last = page.at(-1);
    if (!last || page.length < SWEEP_PAGE_SIZE) return;
    after = keyOf(last);
  }
}
