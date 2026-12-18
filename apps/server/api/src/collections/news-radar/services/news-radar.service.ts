import { createHash } from 'node:crypto';
import type {
  NewsCandidate,
  NewsRadarInput,
} from '@api/collections/news-radar/interfaces/news-radar.interfaces';
import { BuiltInNewsFeedsService } from '@api/collections/news-radar/services/built-in-news-feeds.service';
import {
  rankNews,
  toNewsSummary,
} from '@api/collections/news-radar/utils/news-radar.util';
import { TrendBrandNicheService } from '@api/collections/trends/services/modules/trend-brand-niche.service';
import { TIMEFRAME_HOURS } from '@api/collections/trends/utils/brand-niche.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { CacheService } from '@api/services/cache/cache.service';
import type { NewsSearchArticle } from '@api/services/integrations/news/news.interfaces';
import { NewsService } from '@api/services/integrations/news/news.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { htmlToText } from '@api/shared/utils/html-to-text/html-to-text.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { Timeframe } from '@genfeedai/contracts';
import type { INewsRadar } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const HOUR_MS = 3_600_000;
const DEFAULT_WINDOW_HOURS = 168;
const MAX_FEED_ITEMS = 200;
const MAX_NEWS_ITEMS = 60;
/** Each topic is one more news search. */
const MAX_TOPIC_SEARCHES = 3;
/** The same search serves every brand with that term for an hour. */
const SEARCH_CACHE_SECONDS = 3600;

/**
 * The news one brand should react to: its RSS feeds plus a news search per
 * niche term, joined, deduplicated and ranked on the niche. While its own feeds
 * have no story, built-in feeds for the niche can fill in. Read-only; nothing
 * here drafts or spends.
 */
@Traced()
@Injectable()
export class NewsRadarService {
  constructor(
    private readonly brandNiche: TrendBrandNicheService,
    private readonly builtInFeeds: BuiltInNewsFeedsService,
    private readonly cacheService: CacheService,
    private readonly logger: LoggerService,
    private readonly newsService: NewsService,
    private readonly prisma: PrismaService,
  ) {}

  async read(input: NewsRadarInput): Promise<INewsRadar> {
    const { brandId, organizationId } = input;
    const niche = await this.brandNiche.read(organizationId, brandId);
    if (!niche) throw new NotFoundException('Brand', brandId);

    const topics = input.topics ?? [];
    const searchTerms = [
      ...new Set([...niche.terms, ...topics.slice(0, MAX_TOPIC_SEARCHES)]),
    ];
    const matchTerms = [
      ...new Set([...searchTerms, ...niche.matchTerms, ...topics]),
    ];
    const timeframe = input.timeframe ?? Timeframe.D7;
    const hours = TIMEFRAME_HOURS[timeframe] ?? DEFAULT_WINDOW_HOURS;
    const since = new Date(Date.now() - hours * HOUR_MS);
    const [feedCount, feedItems, ...searches] = await Promise.all([
      this.countFeeds(organizationId, brandId),
      this.readFeedItems(organizationId, brandId, since),
      ...searchTerms.map((term) => this.search(term, timeframe, since)),
    ]);
    const builtInItems = input.includeBuiltInFeeds
      ? await this.discoveryStories(
          matchTerms,
          since,
          feedItems.length === 0,
          searches.includes(null),
        )
      : [];
    const items = rankNews(
      [
        ...feedItems,
        ...searches.flatMap((result) => result ?? []),
        ...builtInItems,
      ],
      matchTerms,
    );
    return {
      items: items.slice(0, MAX_NEWS_ITEMS),
      summary: {
        feedCount,
        nicheTerms: niche.terms,
        totalItems: items.length,
      },
    };
  }

  private async discoveryStories(
    terms: string[],
    since: Date,
    fillPage: boolean,
    searchUnavailable: boolean,
  ): Promise<NewsCandidate[]> {
    if (searchUnavailable)
      return this.builtInFeeds.search(terms, since, fillPage);
    return fillPage ? this.builtInFeeds.read(terms, since) : [];
  }

  /** A feed saved without a brand belongs to every brand of the organization. */
  private countFeeds(organizationId: string, brandId: string): Promise<number> {
    return this.prisma.rssSource.count({
      where: scopedWhere(organizationId, {
        OR: [{ brandId }, { brandId: null }],
        isEnabled: true,
      }),
    });
  }

  private async readFeedItems(
    organizationId: string,
    brandId: string,
    since: Date,
  ): Promise<NewsCandidate[]> {
    const rows = await this.prisma.rssFeedItem.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        createdAt: true,
        imageUrl: true,
        publishedAt: true,
        rssSource: { select: { label: true } },
        summary: true,
        title: true,
        url: true,
      },
      take: MAX_FEED_ITEMS,
      where: scopedWhere(organizationId, {
        AND: [
          { OR: [{ brandId }, { brandId: null }] },
          {
            OR: [
              { publishedAt: { gte: since } },
              { createdAt: { gte: since }, publishedAt: null },
            ],
          },
        ],
        rssSource: { isDeleted: false, isEnabled: true },
      }),
    });
    return rows.map((row) => ({
      imageUrl: row.imageUrl ?? undefined,
      matchedTerms: [],
      origin: 'rss',
      publishedAt: (row.publishedAt ?? row.createdAt).toISOString(),
      sourceName: row.rssSource.label,
      summary: toNewsSummary(row.summary),
      title: htmlToText(row.title),
      url: row.url,
    }));
  }

  /** null means unavailable. A successful empty query is still cacheable. */
  private async search(
    term: string,
    timeframe: Timeframe,
    since: Date,
  ): Promise<NewsCandidate[] | null> {
    if (!this.newsService.isConfigured) return null;
    const termKey = createHash('sha256').update(term).digest('hex');
    const key = `news-radar:search:${timeframe}:${termKey}`;
    let articles = await this.cacheService.get<NewsSearchArticle[]>(key);
    if (!articles) {
      try {
        articles = await this.newsService.searchNews(term, { from: since });
      } catch (error: unknown) {
        this.logger.warn('News search failed', {
          message: error instanceof Error ? error.message : String(error),
          service: NewsRadarService.name,
        });
        return null;
      }
      await this.cacheService.set(key, articles, { ttl: SEARCH_CACHE_SECONDS });
    }
    return articles.map((article) => ({
      ...article,
      matchedTerms: [term],
      origin: 'search',
    }));
  }
}
