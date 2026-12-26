import {
  isPlatformFlagKey,
  MAX_PAGE_SIZE,
  parsePlatformFlags,
} from '@genfeedai/contracts/constants';
import type {
  IBrandOsPreview,
  IBrandOsPreviewRequest,
  IPaginatedResponse,
  IPlatformFlags,
  IPublicBrandAnalytics,
  IPublicBrandReach,
  IPublicNewsletterArchive,
  IPublicNewsletterIssue,
  IPublicNewsletterSubscribeRequest,
  IPublicToolUpload,
  IPublicYoutubeClipperToolSession,
  IPublicYoutubeLongFormToolResult,
  IPublicYoutubeOutliersToolResult,
  IQueryParams,
  PublicYoutubeLongFormOutputType,
} from '@genfeedai/contracts/interfaces';
import { Article } from '@genfeedai/models/content/article.model';
import { Ingredient } from '@genfeedai/models/content/ingredient.model';
import { Post } from '@genfeedai/models/content/post.model';
import { Image } from '@genfeedai/models/ingredients/image.model';
import { Music } from '@genfeedai/models/ingredients/music.model';
import { Video } from '@genfeedai/models/ingredients/video.model';
import { Brand } from '@genfeedai/models/organization/brand.model';
import { Link } from '@genfeedai/models/social/link.model';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import {
  deserializeCollection,
  deserializeResource,
  type JsonApiResponseDocument,
} from '@services/core/json-api';

type ModelConstructor<T> = new (partial: Partial<T>) => T;

/**
 * Ceiling on the number of pages `findAllPublicArticles` will walk. At
 * `MAX_PAGE_SIZE` per page this covers 5,000 published articles, which is far
 * beyond the current corpus while still bounding a build-time crawl if the API
 * ever stops honouring the page cursor.
 */
const MAX_PUBLIC_ARTICLE_PAGES = 50;

function isSuccessOrNotFound(status: number): boolean {
  return (status >= 200 && status < 300) || status === 404;
}

export class PublicService extends HTTPBaseService {
  private static classInstance?: PublicService;

  constructor() {
    super(`${EnvironmentService.apiEndpoint}/public`, '');
  }

  /** The public API has no organization: it never waits for one. */
  protected override isOrganizationGateExempt(): boolean {
    return true;
  }

  public static getInstance(): PublicService {
    if (!PublicService.classInstance) {
      PublicService.classInstance = new PublicService();
    }

    return PublicService.classInstance;
  }

  /**
   * Generic method to fetch a single public resource by ID
   */
  private async fetchOne<T>(
    path: string,
    Model: ModelConstructor<T>,
  ): Promise<T | null> {
    return this.instance
      .get<JsonApiResponseDocument>(path)
      .then((res) => {
        const document = res.data;
        if (!document.data) {
          return null;
        }
        return new Model(deserializeResource<Partial<T>>(document));
      })
      .catch(() => null);
  }

  /**
   * Generic method to fetch a collection of public resources
   */
  private async fetchMany<T>(
    path: string,
    Model: ModelConstructor<T>,
    query?: IQueryParams,
  ): Promise<T[]> {
    return this.instance
      .get<JsonApiResponseDocument>(path, { params: query })
      .then((res) =>
        deserializeCollection<Partial<T>>(res.data).map((d) => new Model(d)),
      )
      .catch(() => []);
  }

  /**
   * One page of a public collection with the API's pagination links, so a
   * server-rendered list can link to the pages around it. A failed request
   * reads as an empty first page, like `fetchMany`.
   */
  private async fetchPage<T>(
    path: string,
    Model: ModelConstructor<T>,
    query: IQueryParams = {},
  ): Promise<IPaginatedResponse<T>> {
    const document = await this.instance
      .get<JsonApiResponseDocument>(path, { params: query })
      .then((res) => res.data)
      .catch(() => null);
    const items = document
      ? deserializeCollection<Partial<T>>(document).map((d) => new Model(d))
      : [];
    const pagination = document?.links?.pagination;
    const page = pagination?.page ?? query.page ?? 1;
    const pageSize = Math.max(
      1,
      pagination?.limit ?? query.limit ?? items.length,
    );
    const total = pagination?.total ?? items.length;
    const totalPages = Math.max(
      1,
      pagination?.pages ?? Math.ceil(total / pageSize),
    );

    return {
      hasNext: page < totalPages,
      hasPrevious: page > 1,
      items,
      page,
      pageSize,
      total,
      totalPages,
    };
  }

  /** Module and feature flags; unavailable or malformed answers reject. */
  public async getPlatformFlags(signal?: AbortSignal): Promise<IPlatformFlags> {
    const response = await this.instance.get<unknown>('platform-flags', {
      signal,
    });
    const data = response.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Platform flags response is invalid');
    }
    const entries = Object.entries(data).filter(([key]) =>
      isPlatformFlagKey(key),
    );
    if (
      entries.length === 0 ||
      entries.some(([, value]) => typeof value !== 'boolean')
    ) {
      throw new Error('Platform flags response is invalid');
    }
    // Missing flags in an older valid response retain contract defaults.
    // Persisted-JSON parsing must never turn HTML/error envelopes into flags.
    return parsePlatformFlags(data);
  }

  public async findPublicProfileBySlug(slug: string): Promise<Brand | null> {
    return await this.instance
      .get<JsonApiResponseDocument>(`brands/slug`, {
        params: { slug },
      })
      .then((res) => {
        const document = res.data;
        if (!document.data) {
          return null;
        }

        return new Brand(deserializeResource<Partial<Brand>>(document));
      });
  }

  /** A creator by id, or null when the brand is missing or not public. */
  public async findPublicBrand(brandId: string): Promise<Brand | null> {
    return this.fetchOne(`brands/${encodeURIComponent(brandId)}`, Brand);
  }

  /** The profile owner's referral code, or null when the brand has none. */
  public async findPublicReferralCode(brandId: string): Promise<string | null> {
    return await this.instance
      .get<{ data?: { code?: string | null } }>(`brands/${brandId}/referral`)
      .then((res) => res.data?.data?.code ?? null);
  }

  /** The creator's lifetime totals, or null when the brand is not public. */
  public async findPublicReach(
    brandId: string,
  ): Promise<IPublicBrandReach | null> {
    return await this.instance
      .get<{
        data?: IPublicBrandReach | null;
      }>(`brands/${encodeURIComponent(brandId)}/reach`)
      .then((res) => res.data?.data ?? null);
  }

  /** The creator's reach by platform, or null when the brand is not public or hides it. */
  public async findPublicAnalytics(
    brandId: string,
  ): Promise<IPublicBrandAnalytics | null> {
    return await this.instance
      .get<{
        data?: IPublicBrandAnalytics | null;
      }>(`brands/${encodeURIComponent(brandId)}/analytics`)
      .then((res) => res.data?.data ?? null);
  }

  /**
   * Ask for a brand's newsletter by email (double opt-in). The answer is the
   * same whether or not the address was already listed.
   */
  public async subscribeToNewsletter(
    input: IPublicNewsletterSubscribeRequest,
  ): Promise<void> {
    await this.instance.post('newsletter/subscribe', input);
  }

  /** A brand's published newsletter issues, newest first, or null if unknown. */
  public async findNewsletterArchive(
    brandId: string,
    page = 1,
  ): Promise<IPublicNewsletterArchive | null> {
    const response = await this.instance.get<{
      data?: IPublicNewsletterArchive;
    }>(`newsletter/brands/${encodeURIComponent(brandId)}/archive`, {
      params: page > 1 ? { page } : undefined,
      validateStatus: isSuccessOrNotFound,
    });
    return response.status === 404 ? null : (response.data.data ?? null);
  }

  /** One published issue as sanitized HTML, or null if it is not public. */
  public async findNewsletterIssue(
    newsletterId: string,
  ): Promise<IPublicNewsletterIssue | null> {
    const response = await this.instance.get<{
      data?: IPublicNewsletterIssue;
    }>(`newsletter/archive/${encodeURIComponent(newsletterId)}`, {
      validateStatus: isSuccessOrNotFound,
    });
    return response.status === 404 ? null : (response.data.data ?? null);
  }

  public async previewBrandOs(
    data: IBrandOsPreviewRequest,
  ): Promise<IBrandOsPreview> {
    return await this.instance
      .post<JsonApiResponseDocument>('brand-os/preview', data)
      .then((res) => deserializeResource<IBrandOsPreview>(res.data));
  }

  /** Where to send a visitor's video before a free tool runs on it. */
  public async createPublicToolUpload(file: File): Promise<IPublicToolUpload> {
    return await this.instance
      .post<JsonApiResponseDocument>('tool-uploads', {
        contentType: file.type,
        filename: file.name.slice(-200),
        sizeBytes: file.size,
      })
      .then((res) => deserializeResource<IPublicToolUpload>(res.data));
  }

  public async createPublicYoutubeClipper(
    uploadToken: string,
    idempotencyKey: string,
  ): Promise<IPublicYoutubeClipperToolSession> {
    return await this.instance
      .post<JsonApiResponseDocument>(
        'youtube-clipper',
        { uploadToken },
        { headers: { 'Idempotency-Key': idempotencyKey } },
      )
      .then((res) =>
        deserializeResource<IPublicYoutubeClipperToolSession>(res.data),
      );
  }

  public async createPublicYoutubeLongForm(
    uploadToken: string,
    outputType: PublicYoutubeLongFormOutputType,
  ): Promise<IPublicYoutubeLongFormToolResult> {
    return await this.instance
      .post<JsonApiResponseDocument>('youtube-long-form', {
        outputType,
        uploadToken,
      })
      .then((res) =>
        deserializeResource<IPublicYoutubeLongFormToolResult>(res.data),
      );
  }

  public async findPublicYoutubeOutliers(
    channel: string,
  ): Promise<IPublicYoutubeOutliersToolResult> {
    return await this.instance
      .post<JsonApiResponseDocument>('youtube-outliers', { channel })
      .then((res) =>
        deserializeResource<IPublicYoutubeOutliersToolResult>(res.data),
      );
  }

  public async getPublicYoutubeClipper(
    previewToken: string,
  ): Promise<IPublicYoutubeClipperToolSession> {
    return await this.instance
      .get<JsonApiResponseDocument>(`youtube-clipper/${previewToken}`)
      .then((res) =>
        deserializeResource<IPublicYoutubeClipperToolSession>(res.data),
      );
  }

  public async requestPublicYoutubeClipperPreview(
    previewToken: string,
    recommendationId?: string,
  ): Promise<IPublicYoutubeClipperToolSession> {
    return await this.instance
      .post<JsonApiResponseDocument>(
        `youtube-clipper/${previewToken}/preview`,
        {
          ...(recommendationId ? { recommendationId } : {}),
        },
      )
      .then((res) =>
        deserializeResource<IPublicYoutubeClipperToolSession>(res.data),
      );
  }

  public async findPublicAccountLinks(brandId: string): Promise<Link[]> {
    return this.fetchMany(`brands/${brandId}/links`, Link);
  }

  public async findPublicBrands(query?: IQueryParams): Promise<Brand[]> {
    return this.fetchMany('brands', Brand, query);
  }

  public async findPublicBrandsPage(
    query?: IQueryParams,
  ): Promise<IPaginatedResponse<Brand>> {
    return this.fetchPage('brands', Brand, query);
  }

  public async findPublicVideos(query?: IQueryParams): Promise<Video[]> {
    return this.fetchMany('videos', Video, query);
  }

  public async findPublicImages(query?: IQueryParams): Promise<Image[]> {
    return this.fetchMany('images', Image, query);
  }

  public async findPublicVideosPage(
    query?: IQueryParams,
  ): Promise<IPaginatedResponse<Video>> {
    return this.fetchPage('videos', Video, query);
  }

  public async findPublicImagesPage(
    query?: IQueryParams,
  ): Promise<IPaginatedResponse<Image>> {
    return this.fetchPage('images', Image, query);
  }

  public async findPublicMusics(query?: IQueryParams): Promise<Music[]> {
    return this.fetchMany('musics', Music, query);
  }

  public async findPublicPosts(query?: IQueryParams): Promise<Post[]> {
    return this.fetchMany('posts', Post, query);
  }

  public async findPublicPostsPage(
    query?: IQueryParams,
  ): Promise<IPaginatedResponse<Post>> {
    return this.fetchPage('posts', Post, query);
  }

  public async findPublicPostsWithSignal(
    query?: IQueryParams,
    signal?: AbortSignal,
  ): Promise<Post[]> {
    return await this.instance
      .get<JsonApiResponseDocument>(`posts`, {
        params: query,
        signal,
      })
      .then((res) =>
        deserializeCollection<Partial<Post>>(res.data).map((d) => new Post(d)),
      );
  }

  public async getPublicVideo(id: string): Promise<Video | null> {
    return this.fetchOne(`videos/${id}`, Video);
  }

  public async getPublicImage(id: string): Promise<Image | null> {
    return this.fetchOne(`images/${id}`, Image);
  }

  public async getPublicMusic(id: string): Promise<Music | null> {
    return this.fetchOne(`musics/${id}`, Music);
  }

  public async findPublicArticles(query?: IQueryParams): Promise<Article[]> {
    return this.fetchMany('articles', Article, query);
  }

  public async findPublicArticlesPage(
    query?: IQueryParams,
  ): Promise<IPaginatedResponse<Article>> {
    return this.fetchPage('articles', Article, query);
  }

  /**
   * Every published article, for SEO surfaces (sitemap, static params) that need
   * the whole corpus. `BaseQueryDto` declares `@Max(100)` on `limit`, so a single
   * oversized request is rejected with a 400 by the API's ValidationPipe; walk
   * pages at the cap instead. A failed request rejects rather than reading as
   * an empty page: callers that fall back when the corpus cannot be loaded
   * (the sitemap) must be able to tell an outage from "no articles".
   */
  public async findAllPublicArticles(
    query?: Omit<IQueryParams, 'limit' | 'page'>,
  ): Promise<Article[]> {
    const articles: Article[] = [];

    for (let page = 1; page <= MAX_PUBLIC_ARTICLE_PAGES; page += 1) {
      const pageArticles = await this.instance
        .get<JsonApiResponseDocument>('articles', {
          params: { ...query, limit: MAX_PAGE_SIZE, page },
        })
        .then((res) =>
          deserializeCollection<Partial<Article>>(res.data).map(
            (data) => new Article(data),
          ),
        );

      articles.push(...pageArticles);

      if (pageArticles.length < MAX_PAGE_SIZE) {
        break;
      }
    }

    return articles;
  }

  public async getPublicArticle(id: string): Promise<Article | null> {
    return this.fetchOne(`articles/${id}`, Article);
  }

  /**
   * The generations a published article embeds as blocks, with their output,
   * model and (unless the author hid it) prompt. Empty when there are none or
   * the article is not public. A failed request rejects, so a caller never
   * mistakes an outage for media that does not exist.
   */
  public async findArticleGenerations(
    articleId: string,
  ): Promise<Ingredient[]> {
    const res = await this.instance.get<JsonApiResponseDocument>(
      `articles/${encodeURIComponent(articleId)}/generations`,
      { validateStatus: isSuccessOrNotFound },
    );
    return res.status === 404
      ? []
      : deserializeCollection<Partial<Ingredient>>(res.data).map(
          (generation) => new Ingredient(generation),
        );
  }

  /**
   * `previewToken` is the signed grant that unlocks an unpublished article.
   * Without it the API only ever returns published content.
   *
   * Resolves `null` only for a genuine 404. Network errors, timeouts and 5xx
   * responses reject, so a server-rendered page fails (and Next.js keeps the
   * last good ISR page) instead of caching a 404 for an article that exists.
   * 404 is let through `validateStatus` so it never reaches the response
   * interceptor, whose error shape differs between development and production.
   */
  public async getPublicArticleBySlug(
    slug: string,
    previewToken?: string,
  ): Promise<Article | null> {
    const res = await this.instance.get<JsonApiResponseDocument>(
      `articles/slug/${slug}`,
      {
        params: previewToken ? { previewToken } : {},
        validateStatus: isSuccessOrNotFound,
      },
    );

    if (res.status === 404 || !res.data?.data) {
      return null;
    }

    return new Article(deserializeResource<Partial<Article>>(res.data));
  }

  public async findPublicIngredientsPage(
    query?: IQueryParams,
  ): Promise<IPaginatedResponse<Ingredient>> {
    return this.fetchPage('posts/ingredients', Ingredient, query);
  }

  public async getPublicIngredient(id: string): Promise<Ingredient | null> {
    return this.fetchOne(`posts/ingredients/${id}`, Ingredient);
  }

  /** `brandId` scopes the read to one creator: another brand's post is null. */
  public async getPublicPost(
    id: string,
    brandId?: string,
  ): Promise<Post | null> {
    return this.fetchOne(
      brandId
        ? `posts/${encodeURIComponent(id)}?brand=${encodeURIComponent(brandId)}`
        : `posts/${id}`,
      Post,
    );
  }
}
