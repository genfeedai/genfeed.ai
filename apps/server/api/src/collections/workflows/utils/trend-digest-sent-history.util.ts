import type { CacheService } from '@api/services/cache/cache.service';
import { type TrendDigestItem, trendDigestItemKey } from '@genfeedai/helpers';

const DIGEST_SENT_CACHE_PREFIX = 'trends:digest-sent';
/** A clip stays out of the digest for two weeks after it was shown. */
const DIGEST_SENT_TTL_SECONDS = 14 * 24 * 60 * 60;
/** Bounds the remembered list; the digest shows at most a few rows a day. */
const DIGEST_SENT_KEY_LIMIT = 200;

/** Keys of the videos and topics this org's earlier digests already showed. */
export async function readSentDigestKeys(
  cache: CacheService,
  organizationId: string,
): Promise<ReadonlySet<string>> {
  const stored = await cache.get<string[]>(
    cache.generateKey(DIGEST_SENT_CACHE_PREFIX, organizationId),
  );
  return new Set(Array.isArray(stored) ? stored : []);
}

/**
 * Remembers what this digest shows so tomorrow's lead story is a different
 * clip. Recorded when the digest is built, like the once-a-day marker, so a
 * send that fails is not retried with the same lead.
 */
export async function rememberSentDigestKeys(
  cache: CacheService,
  organizationId: string,
  previous: ReadonlySet<string>,
  shown: TrendDigestItem[],
): Promise<void> {
  if (shown.length === 0) {
    return;
  }
  const keys = [
    ...previous,
    ...shown.map((item) => trendDigestItemKey(item)),
  ].slice(-DIGEST_SENT_KEY_LIMIT);
  await cache.set(
    cache.generateKey(DIGEST_SENT_CACHE_PREFIX, organizationId),
    keys,
    { ttl: DIGEST_SENT_TTL_SECONDS },
  );
}
