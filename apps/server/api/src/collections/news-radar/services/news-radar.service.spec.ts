import { NewsRadarService } from '@api/collections/news-radar/services/news-radar.service';
import type { TrendBrandNicheService } from '@api/collections/trends/services/modules/trend-brand-niche.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { CacheService } from '@api/services/cache/cache.service';
import type { NewsService } from '@api/services/integrations/news/news.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Timeframe } from '@genfeedai/contracts';
import type { LoggerService } from '@libs/logger/logger.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const INPUT = { brandId: 'brand-1', organizationId: 'org-1' };

describe('NewsRadarService', () => {
  const brandNiche = { read: vi.fn() };
  const cache = { get: vi.fn(), set: vi.fn() };
  const logger = { warn: vi.fn() };
  const news = { isConfigured: true, searchNews: vi.fn() };
  const prisma = {
    rssFeedItem: { findMany: vi.fn() },
    rssSource: { count: vi.fn() },
  };
  let service: NewsRadarService;

  beforeEach(() => {
    vi.resetAllMocks();
    news.isConfigured = true;
    brandNiche.read.mockResolvedValue({ terms: ['coffee', 'tea'] });
    cache.get.mockResolvedValue(null);
    news.searchNews.mockResolvedValue([]);
    prisma.rssFeedItem.findMany.mockResolvedValue([]);
    prisma.rssSource.count.mockResolvedValue(0);
    service = new NewsRadarService(
      brandNiche as unknown as TrendBrandNicheService,
      cache as unknown as CacheService,
      logger as unknown as LoggerService,
      news as unknown as NewsService,
      prisma as unknown as PrismaService,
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

  it('does not search without a news key', async () => {
    news.isConfigured = false;
    await service.read(INPUT);
    expect(cache.get).not.toHaveBeenCalled();
    expect(news.searchNews).not.toHaveBeenCalled();
  });
});
