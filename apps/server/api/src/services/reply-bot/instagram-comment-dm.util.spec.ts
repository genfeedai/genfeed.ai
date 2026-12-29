import {
  containsKeyword,
  matchesCommentKeywords,
  renderDmTemplate,
} from '@api/services/reply-bot/instagram-comment-dm.util';
import { describe, expect, it } from 'vitest';

describe('containsKeyword', () => {
  it.each([
    ['LINK', 'link', true],
    ['send me the link!', 'link', true],
    ['link.', 'link', true],
    ['💬 link 🔥', 'link', true],
    ['linkedin', 'link', false],
    ['unlinked', 'link', false],
    ['send me the guide', 'send me', true],
    ['SEND   me', 'send me', true],
    ['price (usd)', '(usd)', true],
    ['anything', '', false],
    ['anything', '   ', false],
    ['café', 'café', true],
    ['cafés', 'café', false],
  ])('%j contains %j -> %s', (text, keyword, expected) => {
    expect(containsKeyword(text, keyword)).toBe(expected);
  });
});

describe('containsKeyword normalisation', () => {
  it('matches a styled lookalike of the keyword', () => {
    expect(containsKeyword('𝐋𝐈𝐍𝐊 please', 'link')).toBe(true);
  });
});

describe('matchesCommentKeywords', () => {
  it('needs one include keyword', () => {
    expect(
      matchesCommentKeywords('guide pls', {
        includeKeywords: ['link', 'guide'],
      }),
    ).toBe(true);
    expect(
      matchesCommentKeywords('nice', { includeKeywords: ['link', 'guide'] }),
    ).toBe(false);
  });

  it('never matches when no include keywords are configured', () => {
    expect(matchesCommentKeywords('link', {})).toBe(false);
    expect(matchesCommentKeywords('link', { includeKeywords: [] })).toBe(false);
  });

  it('lets an exclude keyword veto a match', () => {
    expect(
      matchesCommentKeywords('link scam', {
        excludeKeywords: ['scam'],
        includeKeywords: ['link'],
      }),
    ).toBe(false);
  });
});

describe('renderDmTemplate', () => {
  it('fills username and link', () => {
    expect(
      renderDmTemplate('Hi {username}, here: {link}', {
        link: 'https://x.test/g',
        username: 'ada',
      }),
    ).toBe('Hi ada, here: https://x.test/g');
  });

  it('removes a placeholder with no value', () => {
    expect(renderDmTemplate('Hi {username}, here you go', {})).toBe(
      'Hi , here you go',
    );
  });
});

describe('renderDmTemplate replacement tokens', () => {
  it('inserts a link containing $ sequences literally', () => {
    expect(
      renderDmTemplate('Get it: {link}', {
        link: 'https://example.test/$&?a=$1',
      }),
    ).toBe('Get it: https://example.test/$&?a=$1');
  });
});
