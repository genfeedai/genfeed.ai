import { isXMentionDelivery } from '@api/services/reply-bot/x-mention-event.util';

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
