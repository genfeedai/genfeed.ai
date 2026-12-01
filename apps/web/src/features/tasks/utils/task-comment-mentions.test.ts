import { describe, expect, it } from 'vitest';
import {
  collectMentionedUserIds,
  splitCommentBody,
} from './task-comment-mentions';

describe('collectMentionedUserIds', () => {
  it('returns each tagged teammate once, in the order they were tagged', () => {
    const document = {
      content: [
        {
          content: [
            { attrs: { userId: 'user-marco' }, type: 'teamMention' },
            { text: ' and ', type: 'text' },
            { attrs: { userId: 'user-sofia' }, type: 'teamMention' },
            { attrs: { userId: 'user-marco' }, type: 'teamMention' },
          ],
          type: 'paragraph',
        },
      ],
      type: 'doc',
    };

    expect(collectMentionedUserIds(document)).toEqual([
      'user-marco',
      'user-sofia',
    ]);
  });

  it('returns nothing for a comment without tags', () => {
    expect(
      collectMentionedUserIds({
        content: [
          {
            content: [{ text: 'Looks good', type: 'text' }],
            type: 'paragraph',
          },
        ],
        type: 'doc',
      }),
    ).toEqual([]);
  });
});

describe('splitCommentBody', () => {
  it('marks the names the server resolved as mentions', () => {
    expect(
      splitCommentBody('@Marco Rossi can you check this?', [
        { id: 'user-marco', name: 'Marco Rossi' },
      ]),
    ).toEqual([
      { isMention: true, text: '@Marco Rossi' },
      { isMention: false, text: ' can you check this?' },
    ]);
  });

  it('keeps an @ that is not a resolved mention as plain text', () => {
    expect(
      splitCommentBody('Ping @someone', [{ id: 'user-marco', name: 'Marco' }]),
    ).toEqual([{ isMention: false, text: 'Ping @someone' }]);
  });

  it('prefers the longest name', () => {
    expect(
      splitCommentBody('@Marco Rossi hi', [
        { id: 'a', name: 'Marco' },
        { id: 'b', name: 'Marco Rossi' },
      ]),
    ).toEqual([
      { isMention: true, text: '@Marco Rossi' },
      { isMention: false, text: ' hi' },
    ]);
  });
});
