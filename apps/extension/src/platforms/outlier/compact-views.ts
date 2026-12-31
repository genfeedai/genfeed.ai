const COMPACT_VIEWS = /^([\d.,]+)\s*([KMB])?(?:\s+views?)?$/i;
const NO_VIEWS = /^no views$/i;
const THOUSANDS_SEPARATOR = /,/g;
const MULTIPLIER: Record<string, number> = {
  B: 1_000_000_000,
  K: 1_000,
  M: 1_000_000,
};

/** "4.4M", "812K", "1,234 views" or "No views" read off the page; null when it is none of these. */
export function parseCompactViews(text: string): number | null {
  const value = text.trim();
  if (NO_VIEWS.test(value)) {
    return 0;
  }
  const match = COMPACT_VIEWS.exec(value);
  if (!match) {
    return null;
  }
  const number = Number.parseFloat(match[1].replace(THOUSANDS_SEPARATOR, ''));
  if (!Number.isFinite(number)) {
    return null;
  }
  return Math.round(number * (MULTIPLIER[match[2]?.toUpperCase()] ?? 1));
}
