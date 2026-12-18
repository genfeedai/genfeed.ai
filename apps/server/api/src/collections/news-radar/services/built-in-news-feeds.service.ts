import { createHash } from 'node:crypto';
import {
  type BuiltInNewsFeed,
  GENERAL_NEWS_FEEDS,
} from '@api/collections/news-radar/data/built-in-news-feeds';
import type { NewsCandidate } from '@api/collections/news-radar/interfaces/news-radar.interfaces';
import { selectBuiltInNewsFeeds } from '@api/collections/news-radar/utils/built-in-news-feeds.util';
import { toNewsSummary } from '@api/collections/news-radar/utils/news-radar.util';
import { fetchFeedXml } from '@api/collections/rss-sources/utils/fetch-feed-xml.util';
import { matchedNicheTerms } from '@api/collections/trends/utils/brand-niche.util';
import { CacheService } from '@api/services/cache/cache.service';
import { htmlToText } from '@api/shared/utils/html-to-text/html-to-text.util';
import { parseRssFeed } from '@genfeedai/contracts/api-types/contracts/rss-sources.contract';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** One read of a feed serves every brand for an hour. */
const FEED_CACHE_SECONDS = 3600;
/** A feed that is down must not slow every page load until it is back. */
const FAILED_FEED_CACHE_SECONDS = 300;
/** Someone is waiting for the page, unlike in the RSS sweep. */
const FEED_TIMEOUT_MS = 6000;
const MAX_STORIES_PER_FEED = 40;

/** Reads the built-in publisher feeds that fit a brand's niche. */
@Traced()
@Injectable()
export class BuiltInNewsFeedsService {
  constructor(
    private readonly cacheService: CacheService,
    private readonly logger: LoggerService,
  ) {}

  /** General news when the niche feeds have no story in the window. */
  async read(terms: readonly string[], since: Date): Promise<NewsCandidate[]> {
    const feeds = selectBuiltInNewsFeeds(terms);
    const stories = await this.readFeeds(feeds, since);
    return stories.length > 0 || feeds === GENERAL_NEWS_FEEDS
      ? stories
      : this.readFeeds(GENERAL_NEWS_FEEDS, since);
  }

  /** Search public headlines locally. Never send brand terms to publishers. */
  async search(
    terms: string[],
    since: Date,
    fillPage: boolean,
  ): Promise<NewsCandidate[]> {
    const feeds = selectBuiltInNewsFeeds(terms);
    const extra = GENERAL_NEWS_FEEDS.filter(
      (general) => !feeds.some((feed) => feed.url === general.url),
    );
    const [niche, general] = await Promise.all([
      this.readFeeds(feeds, since),
      this.readFeeds(extra, since),
    ]);
    const results: NewsCandidate[] = [];
    for (const story of [...niche, ...general]) {
      const matchedTerms = matchedNicheTerms(
        { title: story.title, description: story.summary },
        terms,
      );
      if (matchedTerms.length > 0) {
        results.push({ ...story, matchedTerms, origin: 'search' });
      } else if (fillPage && (niche.length === 0 || niche.includes(story))) {
        results.push(story);
      }
    }
    return results;
  }

  private async readFeeds(
    feeds: readonly BuiltInNewsFeed[],
    since: Date,
  ): Promise<NewsCandidate[]> {
    const stories = await Promise.all(feeds.map((feed) => this.readFeed(feed)));
    const now = Date.now();
    return stories.flat().filter(({ publishedAt }) => {
      const time = publishedAt ? Date.parse(publishedAt) : Number.NaN;
      return time >= since.getTime() && time <= now;
    });
  }

  private async readFeed(feed: BuiltInNewsFeed): Promise<NewsCandidate[]> {
    const urlKey = createHash('sha256').update(feed.url).digest('hex');
    const key = `news-radar:feed:${urlKey}`;
    const kept = await this.cacheService.get<NewsCandidate[]>(key);
    if (kept) return kept;

    let stories: NewsCandidate[] = [];
    let ttl = FAILED_FEED_CACHE_SECONDS;
    try {
      const items = parseRssFeed(await fetchFeedXml(feed.url, FEED_TIMEOUT_MS));
      stories = items.slice(0, MAX_STORIES_PER_FEED).map((item) => ({
        imageUrl: item.imageUrl ?? undefined,
        matchedTerms: [],
        origin: 'rss',
        publishedAt: item.publishedAt ?? undefined,
        sourceName: feed.label,
        summary: toNewsSummary(item.summary),
        title: htmlToText(item.title),
        url: item.url,
      }));
      ttl = FEED_CACHE_SECONDS;
    } catch (error: unknown) {
      this.logger.warn('Built-in news feed could not be read', {
        feedUrl: feed.url,
        message: error instanceof Error ? error.message : String(error),
        service: BuiltInNewsFeedsService.name,
      });
    }
    await this.cacheService.set(key, stories, { ttl });
    return stories;
  }
}
