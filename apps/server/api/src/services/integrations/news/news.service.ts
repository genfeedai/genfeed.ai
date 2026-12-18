import type {
  NewsSearchArticle,
  NewsSearchOptions,
} from '@api/services/integrations/news/news.interfaces';
import { isRecord, readString } from '@genfeedai/utils/data/extract.util';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const NEWS_API_ENDPOINT = 'https://newsapi.org/v2/everything';
const NEWS_API_ROOT = /^https:\/\/newsapi\.org\/v2\/?$/i;
const NEWS_SEARCH_PAGE_SIZE = 20;
/** The News API keeps withdrawn stories in results under this title. */
const REMOVED_STORY_TITLE = '[Removed]';

function toArticle(value: unknown): NewsSearchArticle | null {
  if (!isRecord(value)) return null;
  const title = readString(value.title);
  const url = readString(value.url);
  if (!title || !url || title === REMOVED_STORY_TITLE) return null;
  return {
    imageUrl: readString(value.urlToImage),
    publishedAt: readString(value.publishedAt),
    sourceName: isRecord(value.source)
      ? readString(value.source.name)
      : undefined,
    summary: readString(value.description),
    title,
    url,
  };
}

@Traced()
@Injectable()
export class NewsService {
  private readonly apiKey: string;
  private readonly apiUrl: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
  ) {
    const key = this.configService.get('NEWS_API_KEY')?.trim() ?? '';
    this.apiKey = key.toLowerCase().includes('your_news_api_key') ? '' : key;
    const url = this.configService.get('NEWS_API_URL')?.trim();
    this.apiUrl = !url || NEWS_API_ROOT.test(url) ? NEWS_API_ENDPOINT : url;
  }

  /** False on an install without a News API key: searches then return nothing. */
  get isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  /**
   * The newest stories that mention the query in their title or summary.
   * Throws when the provider fails, so a caller never caches an outage as
   * "no news".
   */
  async searchNews(
    query: string,
    options: NewsSearchOptions = {},
  ): Promise<NewsSearchArticle[]> {
    if (!this.isConfigured) return [];

    const response = await firstValueFrom(
      this.httpService.get<unknown>(this.apiUrl, {
        headers: { 'X-Api-Key': this.apiKey },
        params: {
          ...(options.from ? { from: options.from.toISOString() } : {}),
          pageSize: options.pageSize ?? NEWS_SEARCH_PAGE_SIZE,
          q: query,
          searchIn: 'title,description',
          sortBy: 'publishedAt',
        },
      }),
    );
    const articles = isRecord(response.data) ? response.data.articles : [];
    return (Array.isArray(articles) ? articles : [])
      .map(toArticle)
      .filter((article): article is NewsSearchArticle => article !== null);
  }
}
