import {
  CRYPTO_NEWS_FEEDS,
  GENERAL_NEWS_FEEDS,
} from '@api/collections/news-radar/data/built-in-news-feeds';
import { BuiltInNewsFeedsService } from '@api/collections/news-radar/services/built-in-news-feeds.service';
import type { CacheService } from '@api/services/cache/cache.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const safeFetch = vi.hoisted(() => vi.fn());
vi.mock('@libs/security/destination-guard', () => ({ safeFetch }));

const HOUR_MS = 3_600_000;
const SINCE = new Date(Date.now() - 24 * HOUR_MS);

function feedXml(title: string, hoursAgo: number, url: string): string {
  const date = new Date(Date.now() - hoursAgo * HOUR_MS).toUTCString();
  return `<rss version="2.0"><channel><title>x</title><item><title>${title}</title><link>${url}</link><description>&lt;p&gt;Body&lt;/p&gt;</description><pubDate>${date}</pubDate></item></channel></rss>`;
}

describe('BuiltInNewsFeedsService', () => {
  const kept = new Map<string, unknown>();
  const cache = {
    get: vi.fn(async (key: string) => kept.get(key) ?? null),
    set: vi.fn(async (key: string, value: unknown, _options: unknown) => {
      kept.set(key, value);
      return true;
    }),
  };
  const logger = createMockLogger();
  const service = new BuiltInNewsFeedsService(
    cache as unknown as CacheService,
    logger,
  );

  /** Answers each listed feed with one story; every other feed is down. */
  function answer(feeds: readonly { url: string }[], hoursAgo: number) {
    const urls = feeds.map(({ url }) => url);
    safeFetch.mockImplementation(async (url: string) =>
      urls.includes(url)
        ? new Response(feedXml('A &amp;amp; B', hoursAgo, `${url}#story`))
        : new Response('', { status: 503 }),
    );
  }

  beforeEach(() => {
    kept.clear();
    vi.clearAllMocks();
  });

  it('reads the feeds of the niche as plain text, named by publisher', async () => {
    answer(CRYPTO_NEWS_FEEDS, 1);

    const stories = await service.read(['crypto'], SINCE);

    expect(stories.map(({ sourceName }) => sourceName)).toEqual(
      CRYPTO_NEWS_FEEDS.map(({ label }) => label),
    );
    expect(stories[0]).toMatchObject({
      origin: 'rss',
      summary: 'Body',
      title: 'A & B',
    });
  });

  it('keeps the stories of the feeds that answer when one is down', async () => {
    answer(CRYPTO_NEWS_FEEDS.slice(0, 1), 1);

    const stories = await service.read(['crypto'], SINCE);

    expect(stories.map(({ sourceName }) => sourceName)).toEqual(['CoinDesk']);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('falls back to general news when the niche has no story in the window', async () => {
    safeFetch.mockImplementation(async (url: string) => {
      const isGeneral = GENERAL_NEWS_FEEDS.some((feed) => feed.url === url);
      return new Response(feedXml('Story', isGeneral ? 1 : 48, `${url}#s`));
    });

    const stories = await service.read(['crypto'], SINCE);

    expect(stories.map(({ sourceName }) => sourceName)).toEqual(
      GENERAL_NEWS_FEEDS.map(({ label }) => label),
    );
  });

  it('leaves out a story dated in the future', async () => {
    answer([...CRYPTO_NEWS_FEEDS, ...GENERAL_NEWS_FEEDS], -5);
    expect(await service.read(['crypto'], SINCE)).toEqual([]);
  });

  it('does not ask a publisher again within the hour, and retries a failure sooner', async () => {
    answer(CRYPTO_NEWS_FEEDS.slice(0, 1), 1);
    await service.read(['crypto'], SINCE);
    const asked = safeFetch.mock.calls.length;

    expect(await service.read(['bitcoin'], SINCE)).toHaveLength(1);

    expect(safeFetch.mock.calls.length).toBe(asked);
    expect(cache.set.mock.calls.map((call) => call[2])).toEqual(
      expect.arrayContaining([{ ttl: 3600 }, { ttl: 300 }]),
    );
  });
});
