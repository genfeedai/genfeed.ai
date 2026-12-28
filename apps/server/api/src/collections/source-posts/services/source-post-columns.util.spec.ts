import { toSourcePostColumns } from '@api/collections/source-posts/services/source-post-columns.util';
import { describe, expect, it } from 'vitest';

const columns = (raw: Record<string, unknown>) =>
  toSourcePostColumns({ platform: 'twitter', raw, text: 'Hi' });

describe('toSourcePostColumns', () => {
  it('names the post a reply answers, not the account', () => {
    expect(
      columns({ authorId: 'a', inReplyToId: 'b', inReplyToPostId: '95' }),
    ).toEqual({ inReplyToExternalId: '95', kind: 'REPLY' });
  });

  it('names the quoted post', () => {
    expect(columns({ inReplyToId: null, quotedPostId: '7' })).toEqual({
      kind: 'QUOTE',
      quotedExternalId: '7',
    });
  });

  it('leaves out what the collector did not report, so an update keeps it', () => {
    expect(columns({})).toEqual({});
  });
});
