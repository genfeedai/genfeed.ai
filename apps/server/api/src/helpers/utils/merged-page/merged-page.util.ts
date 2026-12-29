interface PageWindow {
  skip: number;
  take: number;
}

/**
 * What to read of two lists in the same order for one page of them together.
 *
 * The rows before the page hold at most all of the other list, so the rest of
 * them are this list's own and need not be read. A page past the end reads
 * nothing, and a list on its own is read like any other page.
 */
export function mergedPageReads(
  page: PageWindow,
  firstTotal: number,
  secondTotal: number,
): { first: PageWindow; merged: PageWindow; second: PageWindow } {
  const end = page.skip + page.take;
  const read = (otherTotal: number): PageWindow => {
    const skip = Math.max(0, page.skip - otherTotal);
    return { skip, take: end - skip };
  };
  const first = read(secondTotal);
  const second = read(firstTotal);
  return {
    first,
    merged: {
      skip: Math.max(0, page.skip - first.skip - second.skip),
      take: page.take,
    },
    second,
  };
}
