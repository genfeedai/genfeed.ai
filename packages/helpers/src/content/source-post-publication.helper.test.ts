import { describe, expect, it } from 'vitest';
import {
  classifySourcePostPublication,
  isReplyPost,
  isReplyPublication,
  toSourcePostKind,
} from './source-post-publication.helper';

describe('classifySourcePostPublication', () => {
  it.each([
    ['a standalone X post', { authorId: 'u1', inReplyToId: null }, 'post'],
    [
      'a reply to another account',
      { authorId: 'u1', inReplyToId: 'u2' },
      'reply',
    ],
    [
      'a segment of the author’s own thread',
      { authorId: 'u1', inReplyToId: 'u1' },
      'thread_segment',
    ],
    ['a numeric replied-to id', { authorId: 'u1', inReplyToId: 42 }, 'reply'],
    ['a blank replied-to id', { authorId: 'u1', inReplyToId: '  ' }, 'post'],
  ] as const)('reads %s', (_label, raw, kind) => {
    expect(
      classifySourcePostPublication({ platform: 'twitter', raw, text: 'Hi' }),
    ).toBe(kind);
  });

  it('treats a leading mention as a post when the collector recorded no reply', () => {
    expect(
      classifySourcePostPublication({
        platform: 'twitter',
        raw: { inReplyToId: null },
        text: '@genfeed shipped this',
      }),
    ).toBe('post');
  });

  it('reads an X item collected before reply tracking as unknown, or a reply when it opens with a mention', () => {
    expect(
      classifySourcePostPublication({
        platform: 'twitter',
        raw: {},
        text: 'Hi',
      }),
    ).toBe('unknown');
    expect(
      classifySourcePostPublication({
        platform: 'X',
        raw: null,
        text: ' @a hi',
      }),
    ).toBe('reply');
  });

  it('reads other platforms without reply state as posts', () => {
    expect(
      classifySourcePostPublication({
        platform: 'instagram',
        raw: {},
        text: '@friend look',
      }),
    ).toBe('post');
  });
});

describe('isReplyPublication', () => {
  it('counts replies and thread segments, never posts or unknown items', () => {
    expect(isReplyPublication('reply')).toBe(true);
    expect(isReplyPublication('thread_segment')).toBe(true);
    expect(isReplyPublication('post')).toBe(false);
    expect(isReplyPublication('unknown')).toBe(false);
  });
});

describe('isReplyPost', () => {
  it('reads thread children and extension-captured replies as replies', () => {
    expect(isReplyPost({ parentId: 'parent', targetSettings: null })).toBe(
      true,
    );
    expect(
      isReplyPost({
        parentId: null,
        targetSettings: { extensionCapture: { publicationKind: 'reply' } },
      }),
    ).toBe(true);
    expect(
      isReplyPost({
        parentId: null,
        targetSettings: { extensionCapture: { publicationKind: 'post' } },
      }),
    ).toBe(false);
    expect(isReplyPost({ parentId: null, targetSettings: [] })).toBe(false);
  });
});

describe('toSourcePostKind', () => {
  it.each([
    [{ inReplyToId: null }, 'POST'],
    [{ inReplyToId: null, quotedPostId: 'q' }, 'QUOTE'],
    [{ authorId: 'u1', inReplyToId: 'u2', quotedPostId: 'q' }, 'REPLY'],
    [{ authorId: 'u1', inReplyToId: 'u1' }, 'THREAD_SEGMENT'],
    [{}, null],
  ] as const)('stores %j as %s', (raw, kind) => {
    expect(toSourcePostKind({ platform: 'twitter', raw, text: 'Hi' })).toBe(
      kind,
    );
  });
});
