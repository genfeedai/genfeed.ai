import { splitFirstComment } from '@api/collections/posts/services/post-first-comment.util';
import { describe, expect, it } from 'vitest';

describe('splitFirstComment', () => {
  it.each([
    [
      'Monday, again.\n\nFirst comment: #coffee #monday',
      { caption: 'Monday, again.', firstComment: '#coffee #monday' },
    ],
    [
      'Monday, again.\n\nFirst comment:\n#coffee\n#monday',
      { caption: 'Monday, again.', firstComment: '#coffee\n#monday' },
    ],
    [
      'Monday, again.\nfirst comment: #coffee',
      { caption: 'Monday, again.', firstComment: '#coffee' },
    ],
    ['Monday, again. #coffee', { caption: 'Monday, again. #coffee' }],
    ['Monday, again.\n\nFirst comment:', { caption: 'Monday, again.' }],
    ['First comment: #coffee', { caption: 'First comment: #coffee' }],
  ])('splits %j', (text, expected) => {
    expect(splitFirstComment(text)).toEqual(expected);
  });
});
