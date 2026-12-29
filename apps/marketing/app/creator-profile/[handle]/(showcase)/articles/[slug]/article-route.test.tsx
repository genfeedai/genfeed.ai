import type { Article } from '@models/content/article.model';
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const findAllPublicArticles = vi.fn<() => Promise<Article[]>>();
const getPublicArticleBySlug = vi.fn<() => Promise<Article | null>>();
const findArticleGenerations = vi.fn(async (): Promise<unknown[]> => []);
const findPublicProfileBySlug = vi.fn(async () => null);

vi.mock('@services/core/logger.service', () => ({
  logger: { warn: vi.fn() },
}));

vi.mock('@public/models/models-loader', () => ({
  getPublicModels: async () => [],
}));

vi.mock('@services/external/public.service', () => ({
  PublicService: {
    getInstance: () => ({
      findAllPublicArticles,
      findArticleGenerations,
      findPublicProfileBySlug,
      getPublicArticleBySlug,
    }),
  },
}));

const {
  default: ArticleDetailRoute,
  generateMetadata,
  generateStaticParams,
} = await import('./page');
const {
  default: ArticlePreviewRoute,
  generateMetadata: generatePreviewMetadata,
} = await import('./preview/page');
const { getPublicArticleBySlugCached } = await import('./article-loader');

function article(overrides: Partial<Article> = {}): Article {
  return {
    author: 'Ada Lovelace',
    content: '<p>body</p>',
    coverImageUrl: 'https://cdn.genfeed.ai/cover.jpg',
    createdAt: '2026-01-01T00:00:00.000Z',
    id: 'article-1',
    label: 'How agents ship content',
    publishedAt: '2026-01-02T00:00:00.000Z',
    readingTime: 4,
    slug: 'how-agents-ship-content',
    summary: 'A short summary.',
    tags: [{ label: 'agents' }],
    updatedAt: '2026-01-03T00:00:00.000Z',
    wordCount: 900,
    ...overrides,
  } as Article;
}

/**
 * The public and preview routes now delegate their body to the shared
 * `ArticleView` server component (`<ArticleView slug={slug} />`) instead of
 * rendering JSON-LD inline. Next's RSC renderer awaits a nested async
 * component like that automatically; a plain unit test does not, so a route
 * call alone only returns the unresolved element referencing it. Invoking
 * the element's own function type is the one-level-deeper equivalent of what
 * the real renderer does, and it is what actually runs the fetch/notFound
 * logic the tests below assert on.
 */
async function resolveAsyncElement(element: ReactNode): Promise<ReactNode> {
  if (!isValidElement(element)) {
    return element;
  }
  const { type, props } = element as ReactElement<Record<string, unknown>>;
  if (typeof type === 'function') {
    return (type as (elementProps: unknown) => ReactNode | Promise<ReactNode>)(
      props,
    );
  }
  return element;
}

function readJsonLdScripts(element: ReactNode): unknown[] {
  if (!isValidElement(element)) {
    throw new Error('Expected the route to return a React element');
  }
  const fragment = element as ReactElement<{ children?: ReactNode }>;
  return Children.toArray(fragment.props.children)
    .filter(
      (child): child is ReactElement<{ children?: ReactNode; type?: string }> =>
        isValidElement(child) && child.props.type === 'application/ld+json',
    )
    .map((script) => JSON.parse(String(script.props.children)));
}

/** The article body the route renders, wherever the related links sit around it. */
function findArticleDetail(
  element: ReactElement<{ children?: ReactNode }>,
): ReactElement<{ article: Article }> {
  const detail = Children.toArray(element.props.children).find(
    (child): child is ReactElement<{ article: Article }> =>
      isValidElement<{ article?: Article }>(child) &&
      child.props.article !== undefined,
  );
  if (!detail) {
    throw new Error('Expected the route to render the article body');
  }
  return detail;
}

beforeEach(() => {
  findAllPublicArticles.mockReset();
  getPublicArticleBySlug.mockReset();
});

describe('getPublicArticleBySlugCached', () => {
  it('delegates to the public service', async () => {
    getPublicArticleBySlug.mockResolvedValue(article());

    await expect(getPublicArticleBySlugCached('a-slug')).resolves.toMatchObject(
      { id: 'article-1' },
    );
    expect(getPublicArticleBySlug).toHaveBeenCalledWith('a-slug', undefined);
  });

  describe('when the API answers with a gateway error', () => {
    const badGateway = Object.assign(new Error('Bad Gateway'), { status: 502 });

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('serves the article once a retry gets through', async () => {
      getPublicArticleBySlug
        .mockRejectedValueOnce(badGateway)
        .mockResolvedValueOnce(article());

      const result = getPublicArticleBySlugCached('a-slug');
      await vi.runAllTimersAsync();

      await expect(result).resolves.toMatchObject({ id: 'article-1' });
    });

    it('still fails when the API stays down, so no 404 is cached', async () => {
      getPublicArticleBySlug.mockRejectedValue(badGateway);

      const result = getPublicArticleBySlugCached('a-slug');
      const assertion = expect(result).rejects.toBe(badGateway);
      await vi.runAllTimersAsync();

      await assertion;
      expect(getPublicArticleBySlug).toHaveBeenCalledTimes(3);
    });
  });
});

describe('generateStaticParams', () => {
  it('keeps only articles that carry a slug', async () => {
    findAllPublicArticles.mockResolvedValue([
      article({ slug: 'one' }),
      article({ slug: undefined }),
      article({
        brand: { slug: 'shayla' } as Article['brand'],
        slug: 'two',
      }),
    ]);

    await expect(generateStaticParams()).resolves.toEqual([
      { handle: 'genfeedai', slug: 'one' },
      { handle: 'shayla', slug: 'two' },
    ]);
  });

  it('degrades to an empty list when the API fails', async () => {
    findAllPublicArticles.mockRejectedValue(new Error('offline'));

    await expect(generateStaticParams()).resolves.toEqual([]);
  });
});

describe('generateMetadata', () => {
  it('shares the article banner under the creator URL', async () => {
    getPublicArticleBySlug.mockResolvedValue(article());

    const meta = await generateMetadata({
      params: Promise.resolve({ handle: 'genfeedai', slug: 'article-meta' }),
    });

    expect(String(meta.title)).toContain('How agents ship content');
    expect(meta.description).toBe('A short summary.');
    expect(meta.alternates?.canonical).toBe(
      'https://genfeed.ai/@genfeedai/articles/article-meta',
    );
    expect(meta.openGraph?.type).toBe('article');
    expect(meta.twitter?.creator).toBe('@genfeedai');
    expect(meta.openGraph?.images).toMatchObject({
      url: 'https://cdn.genfeed.ai/cover.jpg',
    });
    expect(meta.twitter?.images).toEqual(['https://cdn.genfeed.ai/cover.jpg']);
  });

  it('answers not found for an article filed under another creator', async () => {
    getPublicArticleBySlug.mockResolvedValue(
      article({ brand: { slug: 'shayla' } as Article['brand'] }),
    );

    const meta = await generateMetadata({
      params: Promise.resolve({ handle: 'genfeedai', slug: 'article-meta' }),
    });

    expect(meta.title).toBe('Article not found');
  });

  // Every article without artwork used to share one default card, so a feed of
  // Genfeed links all looked like the same link.
  it('points an artworkless article at its own generated card', async () => {
    getPublicArticleBySlug.mockResolvedValue(
      article({ coverImageUrl: undefined }),
    );

    const meta = await generateMetadata({
      params: Promise.resolve({ handle: 'genfeedai', slug: 'no-artwork' }),
    });

    expect(meta.openGraph?.images).toMatchObject({
      type: 'image/png',
      url: 'https://genfeed.ai/@genfeedai/articles/no-artwork/og',
    });
    expect(meta.twitter?.images).toEqual([
      'https://genfeed.ai/@genfeedai/articles/no-artwork/og',
    ]);
  });

  it('falls back to placeholder copy when label and summary are blank', async () => {
    getPublicArticleBySlug.mockResolvedValue(
      article({
        coverImageUrl: undefined,
        createdAt: undefined,
        label: '   ',
        summary: '',
        updatedAt: undefined,
      }),
    );

    const meta = await generateMetadata({
      params: Promise.resolve({ handle: 'genfeedai', slug: 'blank' }),
    });

    expect(meta.description).toBe('Article');
    expect(String(meta.title)).toContain('Article |');
  });

  it('reports "Article not found" when the API has nothing', async () => {
    getPublicArticleBySlug.mockResolvedValue(null);

    const meta = await generateMetadata({
      params: Promise.resolve({ handle: 'genfeedai', slug: 'missing' }),
    });

    expect(meta.title).toBe('Article not found');
    expect(meta.alternates).toBeUndefined();
  });

  it('treats the sentinel "undefined" id as not found', async () => {
    getPublicArticleBySlug.mockResolvedValue(article({ id: 'undefined' }));

    const meta = await generateMetadata({
      params: Promise.resolve({ handle: 'genfeedai', slug: 'sentinel' }),
    });

    expect(meta.title).toBe('Article not found');
  });
});

describe('ArticleDetailRoute', () => {
  it('renders article and breadcrumb JSON-LD for a published article', async () => {
    getPublicArticleBySlug.mockResolvedValue(article());

    const element = await resolveAsyncElement(
      await ArticleDetailRoute({
        params: Promise.resolve({
          handle: 'genfeedai',
          slug: 'route-published',
        }),
      }),
    );

    const [articleJsonLd, breadcrumbJsonLd] = readJsonLdScripts(element) as [
      {
        headline: string;
        image?: string[];
        keywords?: string;
        author: unknown;
      },
      { itemListElement: Array<{ name: string }> },
    ];

    expect(articleJsonLd.headline).toBe('How agents ship content');
    expect(articleJsonLd.image).toEqual([
      'https://cdn.genfeed.ai/cover.jpg',
      'https://genfeed.ai/@genfeedai/articles/route-published/og',
    ]);
    expect(articleJsonLd.keywords).toBe('agents');
    expect(articleJsonLd.author).toMatchObject({ name: 'Ada Lovelace' });
    expect(breadcrumbJsonLd.itemListElement.map((item) => item.name)).toEqual([
      'Home',
      '@genfeedai',
      'Articles',
      'How agents ship content',
    ]);
  });

  it('attributes an authorless article to Genfeed and defaults the headline', async () => {
    getPublicArticleBySlug.mockResolvedValue(
      article({
        author: '  ',
        coverImageUrl: undefined,
        content: undefined,
        label: '',
        summary: undefined,
        tags: undefined,
        wordCount: 0,
      }),
    );

    const element = await resolveAsyncElement(
      await ArticleDetailRoute({
        params: Promise.resolve({
          handle: 'genfeedai',
          slug: 'route-anonymous',
        }),
      }),
    );

    const [articleJsonLd] = readJsonLdScripts(element) as [
      {
        author: { name: string };
        headline: string;
        image?: string[];
        wordCount?: number;
      },
    ];

    expect(articleJsonLd.author).toMatchObject({ name: 'Genfeed' });
    expect(articleJsonLd.headline).toBe('Article');
    expect(articleJsonLd.wordCount).toBeUndefined();
    expect(articleJsonLd.image).toEqual([
      'https://genfeed.ai/@genfeedai/articles/route-anonymous/og',
    ]);
  });

  it('keeps a numeric author identifier out of the public article byline', async () => {
    getPublicArticleBySlug.mockResolvedValue(
      article({
        author: '23423424',
        user: {
          firstName: 'Vincent',
          handle: '23423424',
          lastName: 'Tellier',
        } as Article['user'],
      }),
    );

    const element = (await resolveAsyncElement(
      await ArticleDetailRoute({
        params: Promise.resolve({
          handle: 'genfeedai',
          slug: 'numeric-author',
        }),
      }),
    )) as ReactElement<{ children?: ReactNode }>;

    const [articleJsonLd] = readJsonLdScripts(element) as [
      { author: { name: string } },
    ];
    const detail = findArticleDetail(element);

    expect(articleJsonLd.author.name).toBe('Vincent Tellier');
    expect(detail.props.article.author).toBe('Vincent Tellier');
  });

  it('gives an embedded generation its permanent address, so the cached page holds no expiring link', async () => {
    getPublicArticleBySlug.mockResolvedValue(article());
    findArticleGenerations.mockResolvedValueOnce([
      {
        category: 'VIDEO',
        id: 'clip-1',
        ingredientUrl:
          'https://cdn.genfeed.ai/public/media/org/a.mp4?Expires=1&Signature=old',
        promptText: '',
      },
    ]);

    const page = (await resolveAsyncElement(
      await ArticleDetailRoute({
        params: Promise.resolve({
          handle: 'genfeedai',
          slug: 'how-agents-ship-content',
        }),
      }),
    )) as ReactElement<{ children?: ReactNode }>;

    expect(findArticleDetail(page).props).toMatchObject({
      generations: {
        'clip-1': {
          url: '/@genfeedai/articles/how-agents-ship-content/media/clip-1',
        },
      },
    });
  });

  it('never forwards a preview token from the public route', async () => {
    getPublicArticleBySlug.mockResolvedValue(article());

    await resolveAsyncElement(
      await ArticleDetailRoute({
        params: Promise.resolve({ handle: 'genfeedai', slug: 'route-public' }),
      }),
    );

    expect(getPublicArticleBySlug).toHaveBeenCalledWith(
      'route-public',
      undefined,
    );
  });

  it('answers with a 404 when the article is missing', async () => {
    getPublicArticleBySlug.mockResolvedValue(null);

    await expect(
      ArticleDetailRoute({
        params: Promise.resolve({ handle: 'genfeedai', slug: 'gone' }),
      }).then(resolveAsyncElement),
    ).rejects.toThrow();
  });

  it('answers with a 404 for an article filed under another creator', async () => {
    getPublicArticleBySlug.mockResolvedValue(
      article({ brand: { slug: 'shayla' } as Article['brand'] }),
    );

    await expect(
      ArticleDetailRoute({
        params: Promise.resolve({ handle: 'genfeedai', slug: 'elsewhere' }),
      }).then(resolveAsyncElement),
    ).rejects.toThrow();
  });

  it('answers with a 404 for the sentinel "undefined" id', async () => {
    getPublicArticleBySlug.mockResolvedValue(article({ id: 'undefined' }));

    await expect(
      ArticleDetailRoute({
        params: Promise.resolve({ handle: 'genfeedai', slug: 'sentinel' }),
      }).then(resolveAsyncElement),
    ).rejects.toThrow();
  });
});

describe('ArticlePreviewRoute', () => {
  it('passes the preview token through and flags an unpublished article', async () => {
    getPublicArticleBySlug.mockResolvedValue(article({ publishedAt: null }));

    const element = (await resolveAsyncElement(
      await ArticlePreviewRoute({
        params: Promise.resolve({ handle: 'genfeedai', slug: 'route-preview' }),
        searchParams: Promise.resolve({ previewToken: 'token-123' }),
      }),
    )) as ReactElement<{ children?: ReactNode }>;

    expect(getPublicArticleBySlug).toHaveBeenCalledWith(
      'route-preview',
      'token-123',
    );

    const detail = Children.toArray(element.props.children).at(
      -1,
    ) as ReactElement<{ isPreview: boolean }>;
    expect(detail.props.isPreview).toBe(true);
  });

  // Next resolves a repeated query key to an array, which must never reach a
  // lookup that expects a single token.
  it('ignores a repeated preview token', async () => {
    getPublicArticleBySlug.mockResolvedValue(article({ publishedAt: null }));

    await resolveAsyncElement(
      await ArticlePreviewRoute({
        params: Promise.resolve({ handle: 'genfeedai', slug: 'route-preview' }),
        searchParams: Promise.resolve({
          previewToken: ['token-123', 'token-456'],
        }),
      }),
    );

    expect(getPublicArticleBySlug).toHaveBeenCalledWith(
      'route-preview',
      undefined,
    );
  });

  // A draft URL that leaks into a crawl must not be indexed under the slug the
  // published article will own.
  it('keeps drafts out of the index', async () => {
    getPublicArticleBySlug.mockResolvedValue(article({ publishedAt: null }));

    const meta = await generatePreviewMetadata({
      params: Promise.resolve({ handle: 'genfeedai', slug: 'route-preview' }),
      searchParams: Promise.resolve({ previewToken: 'token-123' }),
    });

    expect(meta.robots).toEqual({ follow: false, index: false });
    expect(meta.alternates?.canonical).toBe(
      'https://genfeed.ai/@genfeedai/articles/route-preview',
    );
  });
});
