import {
  hasCommentKeyword,
  matchesCommentKeywords,
} from '@api/collections/workflows/utils/comment-keyword-match.util';
import { describe, expect, it } from 'vitest';

describe('hasCommentKeyword', () => {
  it.each([
    ['GTM', 'gtm!'],
    ['GTM', '#GTM'],
    ['GTM', 'GTM please'],
    ['GTM', 'send me the (gtm) guide'],
    ['link please', 'Link   please 🙏'],
    ['café', 'Le CAFÉ est prêt'],
    ['ｇｔｍ', 'gtm'],
    ['c++', 'any c++ tips?'],
  ])('%s answers "%s"', (keyword, text) => {
    expect(hasCommentKeyword(text, keyword)).toBe(true);
  });

  it.each([
    ['GTM', 'gtms'],
    ['GTM', 'agtm'],
    ['price', 'priceless'],
    ['link please', 'link me please'],
    ['café', 'cafés'],
    ['', 'anything'],
    ['   ', 'anything'],
  ])('%s does not answer "%s"', (keyword, text) => {
    expect(hasCommentKeyword(text, keyword)).toBe(false);
  });

  it('treats regex characters in a keyword as text', () => {
    expect(hasCommentKeyword('a.b', 'a.b')).toBe(true);
    expect(hasCommentKeyword('axb', 'a.b')).toBe(false);
  });
});

describe('matchesCommentKeywords', () => {
  it('answers every comment when no keyword is set', () => {
    expect(matchesCommentKeywords('hello', [], [])).toBe(true);
    expect(matchesCommentKeywords('hello', ['', ' '], [])).toBe(true);
  });

  it('needs one of the keywords', () => {
    expect(matchesCommentKeywords('GTM!', ['guide', 'gtm'], [])).toBe(true);
    expect(matchesCommentKeywords('hello', ['guide', 'gtm'], [])).toBe(false);
  });

  it('lets an excluded keyword win over a match', () => {
    expect(matchesCommentKeywords('gtm spam', ['gtm'], ['spam'])).toBe(false);
    expect(matchesCommentKeywords('gtm', [], ['spam'])).toBe(true);
    expect(matchesCommentKeywords('spam', [], ['spam'])).toBe(false);
  });
});
