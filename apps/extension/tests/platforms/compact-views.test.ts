import { describe, expect, it } from 'vitest';
import { parseCompactViews } from '~platforms/outlier/compact-views';

describe('parseCompactViews', () => {
  it.each([
    ['4.4M', 4_400_000],
    ['812K views', 812_000],
    ['1,234 views', 1234],
    ['1 view', 1],
    ['No views', 0],
    ['2.1B', 2_100_000_000],
  ])('%s -> %s', (text, expected) => {
    expect(parseCompactViews(text)).toBe(expected);
  });

  it.each(['', 'Streamed live', '3d ago', '4,4 Mio. Aufrufe'])(
    'rejects %j',
    (text) => {
      expect(parseCompactViews(text)).toBeNull();
    },
  );
});
