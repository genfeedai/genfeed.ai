import type { BuiltInNewsFeedsService } from '@api/collections/news-radar/services/built-in-news-feeds.service';
import { NewsRadarService } from '@api/collections/news-radar/services/news-radar.service';
import type { TrendBrandNicheService } from '@api/collections/trends/services/modules/trend-brand-niche.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { CacheService } from '@api/services/cache/cache.service';
import type { NewsService } from '@api/services/integrations/news/news.service';
import { Timeframe } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const INPUT = { brandId: 'brand-1', organizationId: 'org-1' };

describe('NewsRadarService', () => {
  const brandNiche = { read: vi.fn() };
  const builtInFeeds = { read: vi.fn(), search: vi.fn() };
  const cache = { get: vi.fn(), set: vi.fn() };
  const logger = createMockLogger();
  const news = { isConfigured: true, searchNews: vi.fn() };
  const prisma = {
    rssFeedItem: { findMany: vi.fn() },
    rssSource: { count: vi.fn() },
  };
  let service: NewsRadarService;

  beforeEach(() => {
    vi.resetAllMocks();
    news.isConfigured = true;
    brandNiche.read.mockResolvedValue({
      matchTerms: ['coffee', 'tea'],
      terms: ['coffee', 'tea'],
    });
    builtInFeeds.read.mockResolvedValue([
      {
        matchedTerms: [],
        origin: 'rss',
        publishedAt: '2026-12-12T00:00:00.000Z',
        sourceName: 'Eater',
        title: 'Coffee bars are back',
        url: 'https://eater.example/coffee',
      },
    ]);
    builtInFeeds.search.mockResolvedValue([
      {
        matchedTerms: ['coffee'],
        origin: 'search',
        sourceName: 'BBC News',
        title: 'Coffee prices',
        url: 'https://bbc.example/coffee',
      },
    ]);
    cache.get.mockResolvedValue(null);
    news.searchNews.mockResolvedValue([]);
    prisma.rssFeedItem.findMany.mockResolvedValue([]);
    prisma.rssSource.count.mockResolvedValue(0);
    service = new NewsRadarService(
      brandNiche as unknown as TrendBrandNicheService,
      builtInFeeds as unknown as BuiltInNewsFeedsService,
      cache as unknown as CacheService,
      logger,
      news as unknown as NewsService,
      asPrismaService(prisma),
    );
  });

  it('refuses a brand outside the organization before reading anything', async () => {
    brandNiche.read.mockResolvedValue(null);

    await expect(service.read(INPUT)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.rssFeedItem.findMany).not.toHaveBeenCalled();
    expect(news.searchNews).not.toHaveBeenCalled();
  });

  it("reads the brand's and the organization's feeds, as plain text", async () => {
    prisma.rssSource.count.mockResolvedValue(2);
    prisma.rssFeedItem.findMany.mockResolvedValue([
      {
        createdAt: new Date('2026-12-12T00:00:00.000Z'),
        imageUrl: null,
        publishedAt: null,
        rssSource: { label: 'My feed' },
        summary: '<p>Prices <b>fell</b></p><script>x()</script>',
        title: 'Coffee &amp; milk',
        url: 'https://a.example/1',
      },
    ]);

    const radar = await service.read(INPUT);

    expect(radar.summary).toEqual({
      feedCount: 2,
      nicheTerms: ['coffee', 'tea'],
      totalItems: 1,
    });
    expect(radar.items[0]).toMatchObject({
      matchedTerms: ['coffee'],
      origin: 'rss',
      publishedAt: '2026-12-12T00:00:00.000Z',
      sourceName: 'My feed',
      summary: 'Prices fell',
      title: 'Coffee & milk',
    });
    const where = prisma.rssFeedItem.findMany.mock.calls[0]?.[0].where;
    expect(where).toMatchObject({
      isDeleted: false,
      organizationId: 'org-1',
      rssSource: { isDeleted: false, isEnabled: true },
    });
    expect(where.AND[0]).toEqual({
      OR: [{ brandId: 'brand-1' }, { brandId: null }],
    });
  });

  it('fills an empty page with built-in feeds, ranked on the niche', async () => {
    const radar = await service.read({ ...INPUT, includeBuiltInFeeds: true });

    expect(radar.items).toEqual([
      expect.objectContaining({
        matchedTerms: ['coffee'],
        sourceName: 'Eater',
      }),
    ]);
    expect(radar.summary.feedCount).toBe(0);
  });

  it("leaves built-in feeds out once the brand's own feeds have a story", async () => {
    prisma.rssFeedItem.findMany.mockResolvedValue([
      {
        createdAt: new Date(),
        imageUrl: null,
        publishedAt: new Date(),
        rssSource: { label: 'My feed' },
        summary: null,
        title: 'Own story',
        url: 'https://a.example/1',
      },
    ]);

    const radar = await service.read({ ...INPUT, includeBuiltInFeeds: true });

    expect(radar.items.map((item) => item.sourceName)).toEqual(['My feed']);
  });

  it('lists no built-in story to a caller that did not ask, such as autopilot', async () => {
    expect((await service.read(INPUT)).items).toEqual([]);
  });

  it('searches once per niche term and keeps the answer for an hour', async () => {
    news.searchNews.mockImplementation(async (term: string) => [
      { title: `About ${term}`, url: `https://n.example/${term}` },
    ]);

    const radar = await service.read({ ...INPUT, timeframe: Timeframe.H24 });

    expect(news.searchNews.mock.calls.map(([term]) => term)).toEqual([
      'coffee',
      'tea',
    ]);
    expect(cache.set).toHaveBeenCalledTimes(2);
    expect(cache.set.mock.calls[0]?.[2]).toEqual({ ttl: 3600 });
    expect(radar.items).toHaveLength(2);
    expect(radar.items.every((item) => item.origin === 'search')).toBe(true);
  });

  it("searches an agent's first three topics too, and matches on all of them", async () => {
    news.searchNews.mockImplementation(async (term: string) =>
      term === 'coffee'
        ? [{ title: 'Grinders recalled', url: 'https://n.example/grinders' }]
        : [],
    );

    const radar = await service.read({
      ...INPUT,
      topics: ['espresso', 'roasting', 'latte art', 'grinders'],
    });

    expect(news.searchNews.mock.calls.map(([term]) => term)).toEqual([
      'coffee',
      'tea',
      'espresso',
      'roasting',
      'latte art',
    ]);
    expect(radar.items[0]?.matchedTerms).toEqual(['coffee', 'grinders']);
    expect(radar.summary.nicheTerms).toEqual(['coffee', 'tea']);
  });

  it('matches a feed story on one word of a description-only niche', async () => {
    news.isConfigured = false;
    brandNiche.read.mockResolvedValue({
      matchTerms: ['specialty', 'coffee', 'roaster'],
      terms: ['specialty coffee roaster'],
    });
    prisma.rssFeedItem.findMany.mockResolvedValue([
      {
        createdAt: new Date(),
        imageUrl: null,
        publishedAt: new Date(),
        rssSource: { label: 'My feed' },
        summary: null,
        title: 'Coffee prices fall',
        url: 'https://a.example/1',
      },
    ]);

    const radar = await service.read(INPUT);

    expect(radar.items[0]?.matchedTerms).toEqual(['coffee']);
  });

  it('reuses a kept search', async () => {
    cache.get.mockResolvedValue([
      { title: 'Kept', url: 'https://n.example/kept' },
    ]);

    const radar = await service.read(INPUT);

    expect(news.searchNews).not.toHaveBeenCalled();
    expect(radar.items[0]?.matchedTerms).toEqual(['coffee', 'tea']);
  });

  it('still lists the feeds when the search fails, and keeps no failure', async () => {
    news.searchNews.mockRejectedValue(new Error('rate limited'));
    prisma.rssFeedItem.findMany.mockResolvedValue([
      {
        createdAt: new Date(),
        imageUrl: null,
        publishedAt: new Date(),
        rssSource: { label: 'My feed' },
        summary: null,
        title: 'Coffee',
        url: 'https://a.example/1',
      },
    ]);

    const radar = await service.read(INPUT);

    expect(radar.items).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(cache.set).not.toHaveBeenCalled();
  });

  it.each(['missing', 'failed'])(
    'uses local search for Discovery when NewsAPI is %s',
    async (state) => {
      news.isConfigured = state !== 'missing';
      news.searchNews.mockRejectedValue(new Error('unavailable'));
      const radar = await service.read({ ...INPUT, includeBuiltInFeeds: true });
      expect(radar.items).toMatchObject([
        { origin: 'search', title: 'Coffee prices' },
      ]);
      expect((await service.read(INPUT)).items).toEqual([]);
    },
  );

  it('does not search without a news key', async () => {
    news.isConfigured = false;
    await service.read(INPUT);
    expect(cache.get).not.toHaveBeenCalled();
    expect(news.searchNews).not.toHaveBeenCalled();
  });
});
