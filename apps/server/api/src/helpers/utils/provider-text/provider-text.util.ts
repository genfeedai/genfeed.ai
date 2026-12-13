// Some provider datasets (Apify TikTok captions in particular) deliver emoji
// as literal `\ud83d\udd25` escape text instead of characters. Decode valid
// escaped surrogate pairs and drop escaped halves that cannot form a
// character, so captions render as emoji instead of escape sequences.
const ESCAPED_SURROGATE_PAIR_PATTERN =
  /\\u(d[89ab][0-9a-f]{2})\\u(d[c-f][0-9a-f]{2})/gi;
const ESCAPED_LONE_SURROGATE_PATTERN = /\\ud[89a-f][0-9a-f]{2}/gi;

export function decodeEscapedSurrogates(value: string): string {
  if (!value.includes('\\u')) {
    return value;
  }

  return value
    .replace(ESCAPED_SURROGATE_PAIR_PATTERN, (_match, high, low) =>
      String.fromCharCode(Number.parseInt(high, 16), Number.parseInt(low, 16)),
    )
    .replace(ESCAPED_LONE_SURROGATE_PATTERN, '');
}

/**
 * Truncate by code point so an emoji is never split into a lone surrogate.
 * Appends an ellipsis when the text is cut.
 */
export function truncateByCodePoint(
  value: string,
  maxLength: number,
  ellipsis = '…',
): string {
  const codePoints = Array.from(value);
  if (codePoints.length <= maxLength) {
    return value;
  }

  const keep = Math.max(0, maxLength - ellipsis.length);
  return `${codePoints.slice(0, keep).join('')}${ellipsis}`;
}

/** Decode escaped emoji, then cap length without splitting characters. */
export function normalizeProviderText(
  value: string | null | undefined,
  maxLength?: number,
  ellipsis = '',
): string | undefined {
  if (!value) {
    return undefined;
  }

  const decoded = decodeEscapedSurrogates(value);
  return maxLength === undefined
    ? decoded
    : truncateByCodePoint(decoded, maxLength, ellipsis);
}
