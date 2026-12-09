import {
  crossPostsOfGroup,
  crossPostTextKey,
  groupPublicPosts,
  nonLeadPostIds,
  type PostGroupCandidate,
} from '@api/endpoints/public/utils/public-cross-posts.util';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const native = {
  description: '<p>Shipped the new   studio today &amp; it is fast</p>',
  id: 'native',
  platform: 'genfeed',
  publishedAt: '2026-11-08T10:00:00.000Z',
};

const onX = {
  description: 'Shipped the new studio today & it is fast',
  id: 'x-post',
  platform: 'twitter',
  publishedAt: '2026-11-08T10:01:00.000Z',
  url: 'https://x.com/acme/status/1',
};

const onLinkedIn = {
  description: 'shipped the new studio today & it is fast',
  id: 'li-post',
  platform: 'linkedin',
  publishedAt: '2026-11-09T09:00:00.000Z',
  url: 'https://www.linkedin.com/feed/update/1',
};

const weekLater = {
  ...onX,
  id: 'x-later',
  publishedAt: '2026-11-15T10:00:00.000Z',
  url: 'https://x.com/acme/status/2',
};

const otherText = {
  ...onX,
  description: 'A different post',
  id: 'x-other',
  url: 'https://x.com/acme/status/3',
};

describe('crossPostTextKey', () => {
  it.each([
    ['<p>Hello&nbsp;<b>World</b></p>', 'hello world'],
    ['  spaced\n\nout  ', 'spaced out'],
    [null, ''],
    ['a'.repeat(120), 'a'.repeat(80)],
  ])('reduces %j to %j', (description, expected) => {
    expect(crossPostTextKey(description)).toBe(expected);
  });
});

function idsOf(groups: ReturnType<typeof groupPublicPosts>): string[][] {
  return groups
    .map((group) => group.members.map((member) => member.id).sort())
    .sort((left, right) => (left[0] ?? '').localeCompare(right[0] ?? ''));
}

describe('groupPublicPosts', () => {
  it('puts a native post and its network copies from two days in one group, led by the native post', () => {
    const groups = groupPublicPosts([
      onX,
      onLinkedIn,
      native,
      weekLater,
      otherText,
    ]);

    expect(idsOf(groups)).toEqual([
      ['li-post', 'native', 'x-post'],
      ['x-later'],
      ['x-other'],
    ]);
    const group = groups.find((candidate) =>
      candidate.members.some((member) => member.id === 'native'),
    );
    expect(group?.lead.id).toBe('native');
  });

  it('puts network copies with no native post in one group, led by the first published', () => {
    const [group] = groupPublicPosts([onLinkedIn, onX]);

    expect(group?.members.map((member) => member.id)).toEqual([
      'x-post',
      'li-post',
    ]);
    expect(group?.lead.id).toBe('x-post');
  });

  it('keeps posts of one composer submit together even when their captions differ', () => {
    const groups = groupPublicPosts([
      { ...onX, description: 'Short version', groupId: 'g1' },
      {
        ...onLinkedIn,
        description: 'A long form of the same thing for this network',
        groupId: 'g1',
      },
      { ...otherText, groupId: 'g2' },
    ]);

    expect(idsOf(groups)).toEqual([['li-post', 'x-post'], ['x-other']]);
  });

  it('leaves two posts on the same network apart, however alike they are', () => {
    const repost = {
      ...onX,
      id: 'x-again',
      url: 'https://x.com/acme/status/7',
    };

    expect(idsOf(groupPublicPosts([onX, repost]))).toEqual([
      ['x-again'],
      ['x-post'],
    ]);
  });

  it('pairs nothing without text and no shared group', () => {
    expect(
      idsOf(
        groupPublicPosts([
          { ...onX, description: '' },
          { ...onLinkedIn, description: '' },
        ]),
      ),
    ).toEqual([['li-post'], ['x-post']]);
  });

  it('reads every caption once for 200 native and 1,000 network posts, and groups 600 of the network ones', () => {
    let captionReads = 0;
    const counted = (
      posts: readonly PostGroupCandidate[],
    ): PostGroupCandidate[] =>
      posts.map(({ description, ...post }) => ({
        ...post,
        get description() {
          captionReads += 1;
          return description;
        },
      }));
    const natives = counted(
      Array.from({ length: 200 }, (_, index) => ({
        description: `<p>Post number ${index} about the studio launch, with a long caption ${'text '.repeat(40)}</p>`,
        id: `n-${index}`,
        platform: 'genfeed',
        publishedAt: new Date(Date.UTC(2026, 10, 1) + index * 3_600_000),
      })),
    );
    const networkPosts = counted(
      Array.from({ length: 1000 }, (_, index) => ({
        description: `Post number ${index % 400} about the studio launch, with a long caption ${'text '.repeat(40)}`,
        id: `x-${index}`,
        platform: 'twitter',
        publishedAt: new Date(
          Date.UTC(2026, 10, 1) + (index % 200) * 3_600_000,
        ),
        url: `https://x.com/acme/status/${index}`,
      })),
    );

    const groups = groupPublicPosts([...natives, ...networkPosts]);

    // Work, not time: a pairwise comparison would read a caption 2 x 200 x
    // 1,000 times, and a clock on a busy CI machine says nothing about that.
    expect(captionReads).toBe(natives.length + networkPosts.length);
    const hidden = nonLeadPostIds(groups).filter((id) => id.startsWith('x-'));
    // Each native post leads at most one twitter post on its own network; the
    // rest of the 1,000 stay cards of their own.
    expect(hidden.length).toBeLessThanOrEqual(200);
    expect(hidden.length).toBeGreaterThan(0);
  });
});

describe('nonLeadPostIds', () => {
  it('names every post of a group except its lead', () => {
    expect(
      nonLeadPostIds(groupPublicPosts([native, onX, onLinkedIn, otherText])),
    ).toEqual(expect.arrayContaining(['x-post', 'li-post']));
    expect(
      nonLeadPostIds(groupPublicPosts([native, onX, onLinkedIn, otherText])),
    ).not.toContain('native');
  });
});

describe('crossPostsOfGroup', () => {
  const [group] = groupPublicPosts([
    native,
    onX,
    { ...onX, id: 'x-dup', url: 'https://x.com/acme/status/9' },
    onLinkedIn,
    { ...onLinkedIn, id: 'li-no-url', platform: 'threads', url: null },
  ]);

  it('links each network once, never the Genfeed copy or a post with no link', () => {
    expect(group && crossPostsOfGroup(group, 'native')).toEqual([
      { platform: 'twitter', url: 'https://x.com/acme/status/1' },
      {
        platform: 'linkedin',
        url: 'https://www.linkedin.com/feed/update/1',
      },
    ]);
  });

  it('leaves out the post being read and its own network', () => {
    expect(group && crossPostsOfGroup(group, 'x-post')).toEqual([
      {
        platform: 'linkedin',
        url: 'https://www.linkedin.com/feed/update/1',
      },
    ]);
  });
});

/** The caption key as it was computed before long captions were read in part. */
function wholeCaptionKey(description: string | null | undefined): string {
  const entities: Record<string, string> = {
    '&#39;': "'",
    '&amp;': '&',
    '&gt;': '>',
    '&lt;': '<',
    '&nbsp;': ' ',
    '&quot;': '"',
  };
  return (description ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(
      /&(?:nbsp|amp|lt|gt|quot|#39);/g,
      (entity) => entities[entity] ?? ' ',
    )
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .slice(0, 80);
}

describe('crossPostTextKey on long captions', () => {
  const pieces = fc.constantFrom(
    '<',
    '>',
    '<>',
    '&',
    '&amp;',
    '&nbsp;',
    '&lt;',
    '&gt;',
    ';',
    'a',
    'B',
    ' ',
    '\n',
    'Σ',
    'İ',
    '<b>',
    '</p>',
    '<a href="x">',
    'word ',
    '<img',
    '😀',
  );

  it('matches the whole-caption key for random markup-heavy captions', () => {
    fc.assert(
      fc.property(fc.array(pieces, { maxLength: 400 }), (parts) => {
        const caption = parts.join('');
        expect(crossPostTextKey(caption)).toBe(wholeCaptionKey(caption));
      }),
      { numRuns: 2000 },
    );
  });

  it('matches when the cut falls inside a tag or an entity', () => {
    for (const filler of ['a', '&amp;', '<b>x</b>']) {
      for (let offset = 0; offset < 12; offset += 1) {
        const caption = `${' '.repeat(offset)}${filler.repeat(60)}<a href="https://example.com/${'p'.repeat(300)}">tail &amp; more</a> ${'z'.repeat(200)}`;
        expect(crossPostTextKey(caption)).toBe(wholeCaptionKey(caption));
      }
    }
  });
});
