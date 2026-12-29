import { mergedPageReads } from '@api/helpers/utils/merged-page/merged-page.util';
import { describe, expect, it } from 'vitest';

/** One page of two sorted lists, the way the feeds build it. */
function readPage(
  first: number[],
  second: number[],
  page: { skip: number; take: number },
) {
  const reads = mergedPageReads(page, first.length, second.length);
  const cut = (list: number[], window: { skip: number; take: number }) =>
    list.slice(window.skip, window.skip + window.take);
  const loaded = [...cut(first, reads.first), ...cut(second, reads.second)];
  return {
    docs: cut(
      loaded.sort((a, b) => a - b),
      reads.merged,
    ),
    loaded: loaded.length,
  };
}

describe('mergedPageReads', () => {
  const all = Array.from({ length: 24 }, (_item, index) => index);

  it.each([
    ['taking turns', (item: number) => item % 2 === 0],
    ['one list before the other', (item: number) => item < 9],
    ['the other list first', (item: number) => item >= 9],
    ['only one list', () => true],
    ['a few far apart', (item: number) => item % 11 === 0],
  ])('shows every row once, page by page: %s', (_name, isFirst) => {
    const first = all.filter(isFirst);
    const second = all.filter((item) => !isFirst(item));
    for (const take of [1, 5, 24]) {
      const pages = Array.from(
        { length: Math.ceil(all.length / take) },
        (_page, index) =>
          readPage(first, second, { skip: index * take, take }).docs,
      );
      expect(pages.flat()).toEqual(all);
    }
  });

  it('loads no earlier pages of a list on its own, and nothing past the end', () => {
    expect(readPage(all, [], { skip: 20, take: 2 }).loaded).toBe(2);
    expect(
      readPage(all.slice(0, 20), all.slice(20), { skip: 500, take: 5 }),
    ).toEqual({ docs: [], loaded: 0 });
  });
});
