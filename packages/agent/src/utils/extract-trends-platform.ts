const TRENDS_CARD_ID_PREFIX = 'trends-';

/**
 * The platform of a `trends-<platform|all>-<timestamp>` card id, or `null`
 * when the card does not hold trends.
 */
export function extractTrendsPlatform(id: string | undefined): string | null {
  if (!id?.startsWith(TRENDS_CARD_ID_PREFIX)) {
    return null;
  }

  return (
    id.slice(TRENDS_CARD_ID_PREFIX.length, id.lastIndexOf('-')).trim() || null
  );
}
