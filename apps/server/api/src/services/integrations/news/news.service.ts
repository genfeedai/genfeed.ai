import type {
  NewsSearchArticle,
  NewsSearchOptions,
} from '@api/services/integrations/news/news.interfaces';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const NEWS_SEARCH_PAGE_SIZE = 20;
/** The News API keeps withdrawn stories in results under this title. */
const REMOVED_STORY_TITLE = '[Removed]';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function toArticle(value: unknown): NewsSearchArticle | null {
  if (!isRecord(value)) return null;
  const title = readText(value.title);
  const url = readText(value.url);
  if (!title || !url || title === REMOVED_STORY_TITLE) return null;
  return {
    imageUrl: readText(value.urlToImage),
    publishedAt: readText(value.publishedAt),
    sourceName: isRecord(value.source)
      ? readText(value.source.name)
      : undefined,
    summary: readText(value.description),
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
    this.apiKey = this.configService.get('NEWS_API_KEY') ?? '';
    this.apiUrl =
      this.configService.get('NEWS_API_URL') ||
      'https://newsapi.org/v2/everything';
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
