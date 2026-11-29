import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  plainTextToHtml,
  sanitizeHtml,
} from '../../security/sanitize-html.helper';
import { stripHtmlToPlainText } from '../../security/strip-html.helper';
import { truncateToChannelLimit } from './reply-variants.helper';
import { measureChannelText } from './text-action-text.helper';

/**
 * Text that reaches a person or a platform survives the helpers that clean and
 * cut it (#11699): emoji, combining marks, right-to-left text, HTML and
 * markdown go in, and what comes out is still well-formed text.
 */

const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;

/** `String.prototype.isWellFormed` is newer than the spec typecheck's library. */
const isWellFormed = (value: string) => !LONE_SURROGATE.test(value);

const FIXED = { numRuns: 500, seed: 11699 };
const RANDOM = { numRuns: 500 };

const FRAGMENTS = [
  '🎬',
  '👩‍👩‍👧‍👦',
  '🇲🇹',
  'é',
  'é',
  'مرحبا',
  '日本語',
  '<b>',
  '</b>',
  '<script>x</script>',
  '<img src=x onerror=y>',
  '&amp;',
  '&lt;',
  '&amp;lt;',
  '**bold**',
  '# heading',
  '[link](https://example.com)',
  '\n',
  '\n\n',
  ' ',
  '.',
  '! ',
  '?',
];

/** Strings built from the awkward pieces, plus ordinary and arbitrary text. */
const textArbitrary = fc
  .array(
    fc.oneof(
      fc.constantFrom(...FRAGMENTS),
      fc.string({ maxLength: 8, unit: 'grapheme' }),
      fc.stringMatching(/^[a-z]{1,9}$/),
    ),
    { maxLength: 40 },
  )
  .map((parts) => parts.join(''));

describe.each([
  ['a fixed seed', FIXED],
  ['a random seed', RANDOM],
])('text helpers (%s)', (_name, params) => {
  it('sanitizeHtml gives the same result when applied twice', () => {
    fc.assert(
      fc.property(textArbitrary, (text) => {
        const once = sanitizeHtml(text);

        expect(sanitizeHtml(once), JSON.stringify(text)).toBe(once);
      }),
      params,
    );
  });

  it('plainTextToHtml gives HTML the sanitizer leaves with the same text', () => {
    fc.assert(
      fc.property(textArbitrary, (text) => {
        const html = plainTextToHtml(text);

        expect(
          stripHtmlToPlainText(sanitizeHtml(html)),
          JSON.stringify(text),
        ).toBe(stripHtmlToPlainText(html));
      }),
      params,
    );
  });

  it('sanitized output never carries a script or an event handler', () => {
    fc.assert(
      fc.property(textArbitrary, (text) => {
        const html = sanitizeHtml(text);

        expect(html, JSON.stringify(text)).not.toMatch(/<script|\son\w+\s*=/iu);
      }),
      params,
    );
  });

  it('plain text keeps its words through HTML and back', () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[\p{L}\p{N}\p{M}]{1,8}$/u), {
          maxLength: 12,
          minLength: 1,
        }),
        (words) => {
          const text = words.join(' ');

          expect(stripHtmlToPlainText(plainTextToHtml(text))).toBe(text);
        },
      ),
      params,
    );
  });

  it('truncation fits the limit and never leaves half of a character', () => {
    fc.assert(
      fc.property(
        textArbitrary,
        fc.integer({ max: 120, min: 1 }),
        fc.boolean(),
        (text, limit, weighted) => {
          const cut = truncateToChannelLimit(text, limit, weighted);

          expect(isWellFormed(cut), JSON.stringify({ cut, limit, text })).toBe(
            true,
          );
          expect(
            measureChannelText(cut, weighted),
            JSON.stringify({ cut, limit, text }),
          ).toBeLessThanOrEqual(limit);
        },
      ),
      params,
    );
  });
});

describe('truncation inside an astral character (regression)', () => {
  it('drops the whole emoji instead of leaving half of it', () => {
    // Cutting "aaaa!𐀀 " to 7 code units used to end on a lone high surrogate.
    const cut = truncateToChannelLimit('aaaa!𐀀 ', 7, false);

    expect(isWellFormed(cut)).toBe(true);
    expect(cut).toBe('aaaa!…');
  });
});
