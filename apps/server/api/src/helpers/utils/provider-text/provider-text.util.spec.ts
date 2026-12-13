import {
  decodeEscapedSurrogates,
  normalizeProviderText,
  truncateByCodePoint,
} from '@api/helpers/utils/provider-text/provider-text.util';

describe('provider text', () => {
  describe('decodeEscapedSurrogates', () => {
    it('decodes escaped emoji pairs into characters', () => {
      expect(
        decodeEscapedSurrogates(
          '\\ud83e\\udd26\\ud83c\\udffb ♀ fire \\ud83d\\udd25',
        ),
      ).toBe('🤦🏻 ♀ fire 🔥');
    });

    it('drops escaped halves that cannot form a character', () => {
      expect(decodeEscapedSurrogates('cut here \\ud83e')).toBe('cut here ');
      expect(decodeEscapedSurrogates('\\udd26 orphan')).toBe(' orphan');
    });

    it('leaves other escapes and plain text untouched', () => {
      expect(decodeEscapedSurrogates('path \\u2640 and \\n')).toBe(
        'path \\u2640 and \\n',
      );
      expect(decodeEscapedSurrogates('already 🔥')).toBe('already 🔥');
    });
  });

  describe('truncateByCodePoint', () => {
    it('never splits an emoji into a lone surrogate', () => {
      const result = truncateByCodePoint('ab🔥🔥', 3, '');
      expect(result).toBe('ab🔥');
      // No high surrogate without a low one after it, and no stray low one.
      expect(result).not.toMatch(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/,
      );
    });

    it('appends the ellipsis only when the text is cut', () => {
      expect(truncateByCodePoint('short', 10)).toBe('short');
      expect(truncateByCodePoint('abcdef', 4)).toBe('abc…');
    });
  });

  describe('normalizeProviderText', () => {
    it('decodes before truncating', () => {
      expect(normalizeProviderText('\\ud83d\\udd25\\ud83d\\udd25abc', 2)).toBe(
        '🔥🔥',
      );
    });

    it('returns undefined for empty values', () => {
      expect(normalizeProviderText(undefined)).toBeUndefined();
      expect(normalizeProviderText('')).toBeUndefined();
    });
  });
});
