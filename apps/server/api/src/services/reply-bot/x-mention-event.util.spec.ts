import {
  isXMentionDelivery,
  readXMention,
} from '@api/services/reply-bot/x-mention-event.util';

describe('isXMentionDelivery', () => {
  it('recognises a mention delivery', () => {
    expect(
      isXMentionDelivery({ data: { event_type: 'post.mention.create' } }),
    ).toBe(true);
  });

  it.each([
    ['another X Activity event', { data: { event_type: 'post.create' } }],
    ['a list body', { data: [{ event_type: 'post.mention.create' }] }],
    ['an Account Activity body', { tweet_create_events: [{ id_str: '1' }] }],
    ['an empty body', {}],
    ['no body', null],
    ['text', 'post.mention.create'],
  ])('ignores %s', (_label, payload) => {
    expect(isXMentionDelivery(payload)).toBe(false);
  });
});

const OWN_USER_ID = '900';

function delivery(text: string, post: Record<string, unknown> = {}) {
  return {
    data: {
      event_type: 'post.mention.create',
      filter: { user_id: OWN_USER_ID },
      payload: {
        author_id: '42',
        conversation_id: '100',
        id: '100',
        text,
        ...post,
        entities: {
          mentions: [{ id: OWN_USER_ID, username: 'GenfeedAI' }],
          ...(post.entities as Record<string, unknown> | undefined),
        },
      },
    },
  };
}

describe('readXMention', () => {
  it('reads a mention in a new post', () => {
    expect(
      readXMention(delivery('@GenfeedAI turn my week into a carousel')),
    ).toEqual({
      authorId: '42',
      instruction: 'turn my week into a carousel',
      isPossiblyAutomatic: false,
      isReply: false,
      linkedPostId: undefined,
      ownUserId: OWN_USER_ID,
      ownUsername: 'GenfeedAI',
      postId: '100',
      repliedToId: undefined,
    });
  });

  it('cannot tell who typed a handle at the start of a reply', () => {
    expect(
      readXMention(
        delivery('@bob @genfeedai make this a thread', {
          conversation_id: '50',
          referenced_tweets: [{ id: '60', type: 'replied_to' }],
        }),
      ),
    ).toMatchObject({
      instruction: 'make this a thread',
      isPossiblyAutomatic: true,
      isReply: true,
      repliedToId: '60',
    });
  });

  it('trusts a handle typed inside the text of a reply', () => {
    expect(
      readXMention(
        delivery('@bob love this. @GenfeedAI make it a carousel', {
          conversation_id: '50',
        }),
      ),
    ).toMatchObject({
      instruction: 'love this. @GenfeedAI make it a carousel',
      isPossiblyAutomatic: false,
      isReply: true,
    });
  });

  it('finds the linked post and drops its short link from the instruction', () => {
    expect(
      readXMention(
        delivery('@GenfeedAI make this a reel https://t.co/abc', {
          entities: {
            urls: [
              {
                expanded_url: 'https://x.com/me/status/100/photo/1',
                url: 'https://t.co/own',
              },
              {
                expanded_url: 'https://twitter.com/bob/status/77?s=20',
                url: 'https://t.co/abc',
              },
            ],
          },
        }),
      ),
    ).toMatchObject({ instruction: 'make this a reel', linkedPostId: '77' });
  });

  it.each([
    'https://notx.com/bob/status/77',
    'https://example.com/?u=https://x.com/bob/status/77',
    'https://x.com/bob',
  ])('does not take %s for a post', (expanded_url) => {
    expect(
      readXMention(
        delivery('@GenfeedAI summarise this https://t.co/abc', {
          entities: { urls: [{ expanded_url, url: 'https://t.co/abc' }] },
        }),
      ),
    ).toMatchObject({
      instruction: 'summarise this https://t.co/abc',
      linkedPostId: undefined,
    });
  });

  it('decodes the characters X escapes, once', () => {
    expect(
      readXMention(delivery('@GenfeedAI Q&amp;A &lt;3 &amp;lt;'))?.instruction,
    ).toBe('Q&A <3 &lt;');
  });

  it.each([
    ['a repost', delivery('RT @bob: @GenfeedAI make a carousel')],
    [
      'a marked repost',
      delivery('@GenfeedAI make a carousel', {
        referenced_tweets: [{ id: '1', type: 'retweeted' }],
      }),
    ],
    ['only handles', delivery('@bob @GenfeedAI 👀')],
    ['only a link', delivery('@GenfeedAI https://t.co/abc')],
    [
      'a post that names another account',
      delivery('@GenfeedAI make a carousel', {
        entities: { mentions: [{ id: '1', username: 'GenfeedAI' }] },
      }),
    ],
    ['no author', delivery('@GenfeedAI hi', { author_id: undefined })],
    ['no body', null],
  ])('reads nothing from %s', (_label, body) => {
    expect(readXMention(body)).toBeNull();
  });
});
