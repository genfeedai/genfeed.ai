import {
  planXCommentSync,
  remainingWindow,
  type XCommentSync,
} from '@api/collections/social-inbox/services/ingestion/x-native-comment-windows';
import { describe, expect, it } from 'vitest';

const at = (minute: number, second = 0) =>
  new Date(Date.UTC(2026, 11, 1, 10, minute, second));
const iso = (minute: number, second = 0) => at(minute, second).toISOString();
const sync = (changes: Partial<XCommentSync> = {}): XCommentSync => ({
  activatedAt: iso(0),
  postIds: ['a'],
  readThrough: iso(10),
  windows: [],
  ...changes,
});

describe('planXCommentSync', () => {
  it('reads known posts from the last sync and a new one from its own start', () => {
    const planned = planXCommentSync(
      sync(),
      [
        { externalId: 'late', publishedAt: at(5) },
        { externalId: 'a', publishedAt: at(1) },
      ],
      at(20),
    );
    expect(planned).toMatchObject({
      postIds: ['late', 'a'],
      readThrough: iso(19, 30),
      windows: [
        { from: iso(10), postIds: ['a'], to: iso(19, 30) },
        { from: iso(5), postIds: ['late'], to: iso(19, 30) },
      ],
    });
  });

  it('never reads from before the first sync', () => {
    const { windows } = planXCommentSync(
      sync({ activatedAt: iso(8), postIds: [], readThrough: iso(8) }),
      [{ externalId: 'a', publishedAt: at(1) }],
      at(20),
    );
    expect(windows).toEqual([
      { from: iso(8), postIds: ['a'], to: iso(19, 30) },
    ]);
  });

  it('plans nothing twice within the same second', () => {
    expect(
      planXCommentSync(
        sync(),
        [{ externalId: 'a', publishedAt: at(1) }],
        at(10, 30),
      ).windows,
    ).toEqual([]);
  });
});

describe('remainingWindow', () => {
  const window = { from: iso(0), postIds: ['a'], to: iso(10) };

  it('goes on below the oldest reply and reads its second again', () => {
    expect(
      remainingWindow(window, { hasMore: true, oldestAt: at(5, 7) }),
    ).toEqual({ ...window, to: iso(5, 8) });
  });
  it('always moves on, also when a page ends in the second it started', () => {
    expect(
      remainingWindow(window, { hasMore: true, oldestAt: at(9, 59) })?.to,
    ).toBe(iso(9, 59));
  });
  it('ends with the last page', () => {
    expect(
      remainingWindow(window, { hasMore: false, oldestAt: at(5) }),
    ).toBeNull();
  });
});
