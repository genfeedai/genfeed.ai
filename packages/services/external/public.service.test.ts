import {
  DEFAULT_PLATFORM_FLAGS,
  MAX_PAGE_SIZE,
} from '@genfeedai/contracts/constants';
import { Article } from '@genfeedai/models/content/article.model';
import { Ingredient } from '@genfeedai/models/content/ingredient.model';
import { Post } from '@genfeedai/models/content/post.model';
import { Image } from '@genfeedai/models/ingredients/image.model';
import { Music } from '@genfeedai/models/ingredients/music.model';
import { Video } from '@genfeedai/models/ingredients/video.model';
import { Brand } from '@genfeedai/models/organization/brand.model';
import { Link } from '@genfeedai/models/social/link.model';
import {
  axiosResponse,
  collectionDocument,
  installMockHttp,
  type MockHttpInstance,
  resourceDocument,
} from '@services/__mocks__/http.mock';
import { PublicService } from '@services/external/public.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('PublicService', () => {
  let service: PublicService;
  let http: MockHttpInstance;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new PublicService();
    http = installMockHttp(service);
  });

  it('getInstance returns a singleton', () => {
    const first = PublicService.getInstance();
    expect(PublicService.getInstance()).toBe(first);
  });

  describe('getPlatformFlags', () => {
    it('reads public flags with the caller cancellation signal', async () => {
      const flags = { ...DEFAULT_PLATFORM_FLAGS, studio: false };
      const controller = new AbortController();
      http.get.mockResolvedValue(axiosResponse(flags));

      await expect(
        service.getPlatformFlags(controller.signal),
      ).resolves.toEqual(flags);
      expect(http.get).toHaveBeenCalledWith('platform-flags', {
        signal: controller.signal,
      });
    });

    it('accepts older known booleans and preserves missing-flag compatibility', async () => {
      http.get.mockResolvedValue(
        axiosResponse({ studio: false, future_feature: true }),
      );

      await expect(service.getPlatformFlags()).resolves.toEqual({
        ...DEFAULT_PLATFORM_FLAGS,
        studio: false,
      });
    });

    it.each([
      null,
      '<html>Bad gateway</html>',
      [],
      {},
      { errors: [{ detail: 'Unavailable' }] },
      { future_feature: true },
      { studio: 'false' },
      { studio: false, analytics: null },
    ])(
      'rejects malformed response %j instead of enabling flags',
      async (data) => {
        http.get.mockResolvedValue(axiosResponse(data));

        await expect(service.getPlatformFlags()).rejects.toThrow(
          'Platform flags response is invalid',
        );
      },
    );

    it('preserves an upstream failure for the caller to retry', async () => {
      const error = new Error('502 Bad Gateway');
      http.get.mockRejectedValue(error);

      await expect(service.getPlatformFlags()).rejects.toBe(error);
    });
  });

  describe('findPublicProfileBySlug', () => {
    it('GETs the brand by slug and maps to a Brand', async () => {
      http.get.mockResolvedValue(
        axiosResponse(resourceDocument({ slug: 'acme' }, { id: 'brand_1' })),
      );

      const result = await service.findPublicProfileBySlug('acme');

      expect(http.get).toHaveBeenCalledWith('brands/slug', {
        params: { slug: 'acme' },
      });
      expect(result).toBeInstanceOf(Brand);
      expect(result?.id).toBe('brand_1');
    });

    it('returns null when the document has no data', async () => {
      http.get.mockResolvedValue(axiosResponse({}));
      await expect(
        service.findPublicProfileBySlug('missing'),
      ).resolves.toBeNull();
    });
  });

  it('previewBrandOs POSTs bounded intake and unwraps the handoff', async () => {
    const preview = {
      draft: { brandId: 'preview-1', id: 'preview-1', status: 'partial' },
      expiresAt: '2026-08-26T12:30:00.000Z',
      previewToken: 'a'.repeat(43),
    };
    http.post.mockResolvedValue(
      axiosResponse(resourceDocument(preview, { id: 'preview-1' })),
    );

    const result = await service.previewBrandOs({
      guidance: 'Direct, proof-led guidance.',
    });

    expect(http.post).toHaveBeenCalledWith('brand-os/preview', {
      guidance: 'Direct, proof-led guidance.',
    });
    expect(result).toMatchObject(preview);
  });

  it('asks where to upload a video by its type, name and exact size', async () => {
    const upload = {
      expiresIn: 3600,
      uploadToken: 'upload-token',
      uploadUrl: 'https://bucket.example/signed',
    };
    http.post.mockResolvedValue(
      axiosResponse(resourceDocument(upload, { id: 'upload-1' })),
    );

    await expect(
      service.createPublicToolUpload(
        new File(['12345'], 'talk.mp4', { type: 'video/mp4' }),
      ),
    ).resolves.toMatchObject({ ...upload, id: 'upload-1' });
    expect(http.post).toHaveBeenCalledWith('tool-uploads', {
      contentType: 'video/mp4',
      filename: 'talk.mp4',
      sizeBytes: 5,
    });
  });

  it('creates, polls, and previews a public YouTube clip session by opaque token', async () => {
    const session = {
      expiresAt: '2026-08-26T12:30:00.000Z',
      id: 'session-1',
      preview: { status: 'available' },
      previewToken: 'a'.repeat(43),
      progress: 0,
      recommendations: [],
      status: 'queued',
      transcript: [],
    };
    http.post.mockResolvedValue(
      axiosResponse(resourceDocument(session, { id: session.id })),
    );
    http.get.mockResolvedValue(
      axiosResponse(resourceDocument(session, { id: session.id })),
    );

    await expect(
      service.createPublicYoutubeClipper(
        'upload-token',
        'request-key-1',
      ),
    ).resolves.toMatchObject(session);
    expect(http.post).toHaveBeenCalledWith(
      'youtube-clipper',
      { uploadToken: 'upload-token' },
      { headers: { 'Idempotency-Key': 'request-key-1' } },
    );

    await service.getPublicYoutubeClipper(session.previewToken);
    expect(http.get).toHaveBeenCalledWith(
      `youtube-clipper/${session.previewToken}`,
    );

    await service.requestPublicYoutubeClipperPreview(
      session.previewToken,
      'recommendation-1',
    );
    expect(http.post).toHaveBeenLastCalledWith(
      `youtube-clipper/${session.previewToken}/preview`,
      { recommendationId: 'recommendation-1' },
    );
  });

  it('finds the outlier videos of a public YouTube channel', async () => {
    const found = {
      baselineSampleSize: 20,
      baselineViews: 1000,
      breakoutThreshold: 10,
      channelId: 'UCabcdefghijklmnopqrstuv',
      outlierThreshold: 3,
      outliers: [
        { ratio: 12, tier: 'breakout', videoId: 'video1', views: 12000 },
      ],
      status: 'ready',
      videosAnalyzed: 100,
    };
    http.post.mockResolvedValue(
      axiosResponse(resourceDocument(found, { id: found.channelId })),
    );

    const result = await service.findPublicYoutubeOutliers('@somechannel');

    expect(http.post).toHaveBeenCalledWith('youtube-outliers', {
      channel: '@somechannel',
    });
    expect(result.outliers).toEqual(found.outliers);
    expect(result.status).toBe('ready');
  });

  it('findPublicAccountLinks maps links for the brand', async () => {
    http.get.mockResolvedValue(
      axiosResponse(collectionDocument([{ id: 'link_1', url: 'https://x' }])),
    );

    const result = await service.findPublicAccountLinks('brand_1');

    expect(http.get).toHaveBeenCalledWith('brands/brand_1/links', {
      params: undefined,
    });
    expect(result[0]).toBeInstanceOf(Link);
  });

  it('findArticleGenerations GETs the article blocks as ingredients', async () => {
    http.get.mockResolvedValue(
      axiosResponse({
        data: [
          {
            attributes: { category: 'image', status: 'generated' },
            id: 'ingredient_1',
            type: 'ingredient',
          },
        ],
      }),
    );

    const generations = await service.findArticleGenerations('article_1');

    expect(http.get).toHaveBeenCalledWith('articles/article_1/generations', {
      validateStatus: expect.any(Function),
    });
    expect(generations).toHaveLength(1);
    expect(generations[0]).toBeInstanceOf(Ingredient);
  });

  it('findArticleGenerations rejects when the request fails', async () => {
    http.get.mockRejectedValue(new Error('API unavailable'));

    await expect(service.findArticleGenerations('article_1')).rejects.toThrow(
      'API unavailable',
    );
  });

  it('findArticleGenerations is empty for an article that is not public', async () => {
    http.get.mockResolvedValue({ ...axiosResponse({}), status: 404 });

    await expect(service.findArticleGenerations('article_1')).resolves.toEqual(
      [],
    );
  });

  describe('public collections', () => {
    const collectionCases = [
      ['findPublicBrands', 'brands', Brand],
      ['findPublicVideos', 'videos', Video],
      ['findPublicImages', 'images', Image],
      ['findPublicMusics', 'musics', Music],
      ['findPublicPosts', 'posts', Post],
      ['findPublicArticles', 'articles', Article],
    ] as const;

    it.each(collectionCases)(
      '%s GETs %s and maps models',
      async (method, path, Model) => {
        http.get.mockResolvedValue(
          axiosResponse(collectionDocument([{ id: 'x_1', label: 'Item' }])),
        );

        const result = await service[method]({ limit: 2 });

        expect(http.get).toHaveBeenCalledWith(path, {
          params: { limit: 2 },
        });
        expect(result[0]).toBeInstanceOf(Model);
      },
    );

    const pageCases = [
      ['findPublicBrandsPage', 'brands', Brand],
      ['findPublicPostsPage', 'posts', Post],
      ['findPublicArticlesPage', 'articles', Article],
      ['findPublicIngredientsPage', 'posts/ingredients', Ingredient],
    ] as const;

    it.each(pageCases)(
      '%s GETs %s and keeps the pagination links',
      async (method, path, Model) => {
        http.get.mockResolvedValue(
          axiosResponse(
            collectionDocument([{ id: 'x_1', label: 'Item' }], {
              pagination: { limit: 12, page: 2, pages: 5, total: 49 },
            }),
          ),
        );

        const result = await service[method]({ limit: 12, page: 2 });

        expect(http.get).toHaveBeenCalledWith(path, {
          params: { limit: 12, page: 2 },
        });
        expect(result.items[0]).toBeInstanceOf(Model);
        expect(result).toMatchObject({
          hasNext: true,
          hasPrevious: true,
          page: 2,
          pageSize: 12,
          total: 49,
          totalPages: 5,
        });
      },
    );

    it('derives the page count when the API sends no pagination links', async () => {
      http.get.mockResolvedValue(
        axiosResponse(collectionDocument([{ id: 'a_1' }, { id: 'a_2' }])),
      );

      await expect(
        service.findPublicArticlesPage({ limit: 12, page: 1 }),
      ).resolves.toMatchObject({
        hasNext: false,
        page: 1,
        total: 2,
        totalPages: 1,
      });
    });

    it('a failed page request reads as an empty first page', async () => {
      http.get.mockRejectedValue(new Error('network'));

      await expect(
        service.findPublicIngredientsPage({ limit: 12 }),
      ).resolves.toEqual({
        hasNext: false,
        hasPrevious: false,
        items: [],
        page: 1,
        pageSize: 12,
        total: 0,
        totalPages: 1,
      });
    });

    describe('findAllPublicArticles', () => {
      it('never asks for more than the API accepts', async () => {
        http.get.mockResolvedValue(axiosResponse(collectionDocument([])));

        await service.findAllPublicArticles({ sortBy: 'publishedAt' });

        for (const call of http.get.mock.calls) {
          expect(call[1]?.params?.limit).toBeLessThanOrEqual(MAX_PAGE_SIZE);
        }
      });

      it('walks pages until a short page ends the corpus', async () => {
        const fullPage = Array.from({ length: MAX_PAGE_SIZE }, (_, index) => ({
          id: `article_${index}`,
        }));

        http.get
          .mockResolvedValueOnce(axiosResponse(collectionDocument(fullPage)))
          .mockResolvedValueOnce(
            axiosResponse(collectionDocument([{ id: 'article_last' }])),
          );

        const result = await service.findAllPublicArticles();

        expect(http.get).toHaveBeenCalledTimes(2);
        expect(http.get).toHaveBeenNthCalledWith(1, 'articles', {
          params: { limit: MAX_PAGE_SIZE, page: 1 },
        });
        expect(http.get).toHaveBeenNthCalledWith(2, 'articles', {
          params: { limit: MAX_PAGE_SIZE, page: 2 },
        });
        expect(result).toHaveLength(MAX_PAGE_SIZE + 1);
      });

      it('rejects when a page request fails instead of returning a partial list', async () => {
        const fullPage = Array.from({ length: MAX_PAGE_SIZE }, (_, index) => ({
          id: `article_${index}`,
        }));

        http.get
          .mockResolvedValueOnce(axiosResponse(collectionDocument(fullPage)))
          .mockRejectedValueOnce(new Error('network'));

        await expect(service.findAllPublicArticles()).rejects.toThrow(
          'network',
        );
      });

      it('stops after one request when the first page is short', async () => {
        http.get.mockResolvedValue(
          axiosResponse(collectionDocument([{ id: 'article_1' }])),
        );

        await expect(service.findAllPublicArticles()).resolves.toHaveLength(1);
        expect(http.get).toHaveBeenCalledTimes(1);
      });
    });

    it('collections resolve to [] when the request fails', async () => {
      http.get.mockRejectedValue(new Error('network'));
      await expect(service.findPublicBrands()).resolves.toEqual([]);
    });

    it('findPublicPostsWithSignal forwards the abort signal and does not swallow errors', async () => {
      const controller = new AbortController();
      http.get.mockResolvedValue(
        axiosResponse(collectionDocument([{ id: 'post_1', label: 'P' }])),
      );

      const result = await service.findPublicPostsWithSignal(
        { limit: 1 },
        controller.signal,
      );

      expect(http.get).toHaveBeenCalledWith('posts', {
        params: { limit: 1 },
        signal: controller.signal,
      });
      expect(result[0]).toBeInstanceOf(Post);

      http.get.mockRejectedValue(new Error('aborted'));
      await expect(service.findPublicPostsWithSignal()).rejects.toThrow(
        'aborted',
      );
    });
  });

  describe('public single resources', () => {
    const resourceCases = [
      ['findPublicBrand', 'brands/v_1', Brand],
      ['getPublicVideo', 'videos/v_1', Video],
      ['getPublicImage', 'images/v_1', Image],
      ['getPublicMusic', 'musics/v_1', Music],
      ['getPublicArticle', 'articles/v_1', Article],
      ['getPublicIngredient', 'posts/ingredients/v_1', Ingredient],
      ['getPublicPost', 'posts/v_1', Post],
    ] as const;

    it.each(resourceCases)('%s GETs %s', async (method, path, Model) => {
      http.get.mockResolvedValue(
        axiosResponse(resourceDocument({ label: 'Item' }, { id: 'v_1' })),
      );

      const result = await service[method]('v_1');

      expect(http.get).toHaveBeenCalledWith(path);
      expect(result).toBeInstanceOf(Model);
    });

    it('single resources resolve to null on missing data', async () => {
      http.get.mockResolvedValue(axiosResponse({}));
      await expect(service.getPublicVideo('missing')).resolves.toBeNull();
    });

    it('single resources resolve to null on request failure', async () => {
      http.get.mockRejectedValue(new Error('network'));
      await expect(service.getPublicPost('boom')).resolves.toBeNull();
    });
  });

  describe('getPublicArticleBySlug', () => {
    it('passes the preview token when provided', async () => {
      http.get.mockResolvedValue(
        axiosResponse(resourceDocument({ slug: 'post' }, { id: 'article_1' })),
      );

      const result = await service.getPublicArticleBySlug('post', 'tok_123');

      expect(http.get).toHaveBeenCalledWith('articles/slug/post', {
        params: { previewToken: 'tok_123' },
        validateStatus: expect.any(Function),
      });
      expect(result).toBeInstanceOf(Article);
    });

    it('omits the preview token by default and nulls on an empty document', async () => {
      http.get.mockResolvedValue(axiosResponse({}));
      await expect(service.getPublicArticleBySlug('post')).resolves.toBeNull();
      expect(http.get).toHaveBeenCalledWith('articles/slug/post', {
        params: {},
        validateStatus: expect.any(Function),
      });
    });

    it('returns null on a genuine 404', async () => {
      http.get.mockResolvedValue({ data: {}, status: 404 });
      await expect(service.getPublicArticleBySlug('gone')).resolves.toBeNull();
    });

    it('lets only 2xx and 404 resolve', async () => {
      http.get.mockResolvedValue(axiosResponse({}));
      await service.getPublicArticleBySlug('post');
      const config = http.get.mock.calls[0]?.[1] as {
        validateStatus: (status: number) => boolean;
      };
      expect(config.validateStatus(200)).toBe(true);
      expect(config.validateStatus(404)).toBe(true);
      expect(config.validateStatus(500)).toBe(false);
      expect(config.validateStatus(503)).toBe(false);
      expect(config.validateStatus(403)).toBe(false);
    });

    it('rethrows 5xx and network failures instead of reporting not found', async () => {
      http.get.mockRejectedValue(new Error('Request failed with status 503'));
      await expect(service.getPublicArticleBySlug('post')).rejects.toThrow(
        'status 503',
      );

      http.get.mockRejectedValue(new Error('Network error'));
      await expect(service.getPublicArticleBySlug('post')).rejects.toThrow(
        'Network error',
      );
    });
  });

  describe('findPublicAnalytics', () => {
    it('reads the per-platform reach of a public brand', async () => {
      const analytics = {
        platforms: [
          { engagements: 4, followers: 10, platform: 'twitter', views: 100 },
        ],
        totals: { engagements: 4, followers: 10, views: 100 },
      };
      http.get.mockResolvedValue(axiosResponse({ data: analytics }));

      await expect(service.findPublicAnalytics('brand/1')).resolves.toEqual(
        analytics,
      );
      expect(http.get).toHaveBeenCalledWith('brands/brand%2F1/analytics');
    });

    it('is null when the brand hides its analytics', async () => {
      http.get.mockResolvedValue(axiosResponse({ data: null }));

      await expect(service.findPublicAnalytics('brand-1')).resolves.toBeNull();
    });
  });
});
