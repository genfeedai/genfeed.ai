import type { CacheService } from '@api/services/cache/cache.service';
import { type TrendDigestItem, trendDigestItemKey } from '@genfeedai/helpers';
import { traced } from '@libs/tracing/traced';

const DIGEST_SENT_CACHE_PREFIX = 'trends:digest-sent';
/** A clip stays out of the digest for two weeks after it was shown. */
const DIGEST_SENT_TTL_SECONDS = 14 * 24 * 60 * 60;
const DIGEST_SENT_TTL_MS = DIGEST_SENT_TTL_SECONDS * 1000;
/** Bounds the remembered list; the digest shows at most a few rows a day. */
const DIGEST_SENT_KEY_LIMIT = 200;

interface SentDigestEntry {
  key: string;
  sentAt: number;
}

function historyKey(cache: CacheService, organizationId: string): string {
  return cache.generateKey(DIGEST_SENT_CACHE_PREFIX, organizationId);
}

/** Entries still inside the window. Each one expires on its own timestamp. */
async function readEntries(
  cache: CacheService,
  organizationId: string,
  now: number,
): Promise<SentDigestEntry[]> {
  const stored = await cache.get<SentDigestEntry[]>(
    historyKey(cache, organizationId),
  );
  if (!Array.isArray(stored)) {
    return [];
  }
  return stored.filter(
    (entry) =>
      typeof entry?.key === 'string' &&
      typeof entry.sentAt === 'number' &&
      now - entry.sentAt < DIGEST_SENT_TTL_MS,
  );
}

/** Keys of the videos and topics this org's earlier digests already showed. */
export const readSentDigestKeys = traced(
  'readSentDigestKeys',
  async (
    cache: CacheService,
    organizationId: string,
    now: number = Date.now(),
  ): Promise<ReadonlySet<string>> => {
    const entries = await readEntries(cache, organizationId, now);
    return new Set(entries.map((entry) => entry.key));
  },
);

/**
 * Remembers what this digest shows so tomorrow's lead story is a different
 * clip. Recorded when the digest is built, like the once-a-day marker, so a
 * send that fails is not retried with the same lead. The stored list is read
 * again just before the write, so a digest that finished in between keeps its
 * keys.
 */
export const rememberSentDigestKeys = traced(
  'rememberSentDigestKeys',
  async (
    cache: CacheService,
    organizationId: string,
    shown: TrendDigestItem[],
    now: number = Date.now(),
  ): Promise<void> => {
    if (shown.length === 0) {
      return;
    }
    const current = await readEntries(cache, organizationId, now);
    const entries = [
      ...current,
      ...shown.map((item) => ({ key: trendDigestItemKey(item), sentAt: now })),
    ].slice(-DIGEST_SENT_KEY_LIMIT);
    await cache.set(historyKey(cache, organizationId), entries, {
      ttl: DIGEST_SENT_TTL_SECONDS,
    });
  },
);
