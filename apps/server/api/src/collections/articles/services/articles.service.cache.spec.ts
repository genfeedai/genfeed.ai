import { describe, expect, it, vi } from 'vitest';

// `@genfeedai/prisma` re-exports the generated PrismaClient (packages/prisma/
// src/index.ts -> ../generated/prisma/client/client), which only exists after
// `prisma generate` runs and is heavy to load in a unit test (real driver
// adapter wiring). canonicalPrismaMock() spreads the real, schema-derived
// getModelMeta/PRISMA_MODEL_METADATA (from the light @genfeedai/prisma/testing
// subpath) so BaseService's `getModelMeta('article')` call (base.service.ts)
// sees genuine field/enum metadata without ever importing the heavy client.
vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import type { CreateArticleDto } from '@api/collections/articles/dto/create-article.dto';
import { ArticleInsightsService } from '@api/collections/articles/services/article-insights.service';
import { ArticleRemixService } from '@api/collections/articles/services/article-remix.service';
import { ArticleVersionService } from '@api/collections/articles/services/article-version.service';
import { ArticlesService } from '@api/collections/articles/services/articles.service';
import type { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { CacheService } from '@api/services/cache/cache.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';

interface ArticleQuery {
  orderBy?: unknown;
  where: Record<string, unknown>;
}

/**
 * Focused coverage for the canonical article cache-key invalidation added in
 * #860: every write must bust `articles:list:{orgId}` + `articles:single:{id}`
 * and the shared `articles` tag so HTTP @Cache responses can't go stale —
 * without ever walking the keyspace with SCAN (#2518).
 */
describe('ArticlesService cache invalidation', () => {
  const organizationId = 'org_1';
  const userId = 'user_1';
  const brandId = 'brand_1';

  function buildService(
    options: {
      config?: Record<string, string>;
      genfeedOrganization?: { id: string } | null;
      publicArticlesOrganizationId?: string;
      storedArticle?: Record<string, unknown> | null;
    } = {},
  ) {
    const reads: ArticleQuery[] = [];
    const organizationLookups: Array<Record<string, unknown>> = [];
    const invalidatedKeys: string[][] = [];
    const invalidatedTags: string[][] = [];

    const delegate = {
      create: async (input: { data: Record<string, unknown> }) => ({
        ...input.data,
        id: 'article_1',
      }),
      findFirst: async (query: ArticleQuery) => {
        reads.push(query);
        return options.storedArticle ?? null;
      },
      update: async (input: {
        data: Record<string, unknown>;
        where: { id: string };
      }) => ({ ...input.data, id: input.where.id }),
    };

    const prisma = {
      _runtimeDataModel: {
        models: {
          Article: {
            fields: [
              { name: 'id' },
              { name: 'userId' },
              { name: 'organizationId' },
              { name: 'brandId' },
              { name: 'isDeleted' },
              { name: 'category' },
              { name: 'content' },
              { name: 'label' },
              { name: 'summary' },
            ],
          },
        },
      },
      article: delegate,
    } as unknown as PrismaService;

    const noop = () => undefined;
    const logger = {
      debug: noop,
      error: noop,
      log: noop,
      warn: noop,
    } as unknown as LoggerService;

    const cacheService = {
      invalidateByTags: async () => 0,
    } as unknown as CacheService;

    const cacheInvalidationService = {
      invalidate: async (...keys: string[]) => {
        invalidatedKeys.push(keys);
      },
      invalidateByTags: async (tags: string[]) => {
        invalidatedTags.push(tags);
        return 0;
      },
    } as unknown as CacheInvalidationService;

    const configService = {
      get: (key: string) =>
        key === 'PUBLIC_ARTICLES_ORGANIZATION_ID'
          ? options.publicArticlesOrganizationId
          : options.config?.[key],
    } as unknown as ConfigService;

    const organizationsService =
      options.genfeedOrganization === undefined
        ? undefined
        : ({
            findOne: async (where: Record<string, unknown>) => {
              organizationLookups.push(where);
              return options.genfeedOrganization;
            },
          } as unknown as OrganizationsService);

    const service = new ArticlesService(
      prisma,
      logger,
      configService,
      new ArticleVersionService(logger),
      new ArticleInsightsService(logger, configService),
      new ArticleRemixService(logger),
      undefined, // notificationsService
      undefined, // organizationSettingsService
      undefined, // articlesContentService
      cacheService,
      undefined, // usersService
      organizationsService,
      cacheInvalidationService,
    );

    return {
      invalidatedKeys,
      invalidatedTags,
      organizationLookups,
      reads,
      service,
    };
  }

  describe('website revalidation', () => {
    const config = {
      GENFEEDAI_PUBLIC_URL: 'https://genfeed.ai',
      GENFEEDAI_REVALIDATE_TOKEN: 'secret-token',
    };
    const publicArticle = {
      brand: { isDeleted: false, scope: 'PUBLIC', slug: 'mantella' },
      id: 'article_1',
      organizationId: organizationId,
      slug: 'old-title',
      status: 'PUBLISHED',
    };

    it('refreshes the public pages when a published article is deleted', async () => {
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
      vi.stubGlobal('fetch', fetchMock);
      try {
        const { service } = buildService({
          config,
          genfeedOrganization: { id: 'org_genfeed' },
          storedArticle: publicArticle,
        });

        await service.removeArticle(
          'article_1',
          userId,
          organizationId,
          brandId,
        );
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe('https://genfeed.ai/api/revalidate');
        expect(JSON.parse(init.body)).toEqual({
          articleSlugs: ['old-title'],
          handle: 'mantella',
        });
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('leaves the website alone when a draft is deleted', async () => {
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
      vi.stubGlobal('fetch', fetchMock);
      vi.useFakeTimers();
      try {
        const { service } = buildService({
          config,
          genfeedOrganization: { id: 'org_genfeed' },
          storedArticle: { ...publicArticle, status: 'DRAFT' },
        });

        await service.removeArticle(
          'article_1',
          userId,
          organizationId,
          brandId,
        );
        await vi.advanceTimersByTimeAsync(20);

        expect(fetchMock).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
        vi.unstubAllGlobals();
      }
    });
  });

  it('binds a preview read to the signed article even when slugs collide', async () => {
    const { reads, service } = buildService();

    await service.findPublicArticleBySlug('shared-slug', 'article_2');

    expect(reads).toEqual([
      expect.objectContaining({
        where: {
          // No resolvable Genfeed organization: only a public brand hosts it.
          AND: [
            {
              OR: [
                { organizationId: { in: [] } },
                { brand: { is: { isDeleted: false, scope: 'PUBLIC' } } },
              ],
            },
          ],
          id: 'article_2',
          isDeleted: false,
          slug: 'shared-slug',
        },
      }),
    ]);
  });

  it('keeps ordinary slug reads restricted to published articles', async () => {
    const { reads, service } = buildService();

    await service.findPublicArticleBySlug('shared-slug');

    expect(reads).toEqual([
      {
        include: {
          brand: {
            select: {
              id: true,
              isDeleted: true,
              label: true,
              scope: true,
              slug: true,
            },
          },
        },
        // Deterministic: the earliest release wins if a legacy duplicate survives.
        orderBy: [{ publishedAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        where: expect.objectContaining({
          isDeleted: false,
          publishedAt: { lte: expect.any(Date) },
          slug: 'shared-slug',
          status: 'PUBLISHED',
        }),
      },
    ]);
    expect(reads[0]?.where).not.toHaveProperty('id');
  });

  it('serves public slugs from the Genfeed organization or a public brand, resolved once', async () => {
    const { organizationLookups, reads, service } = buildService({
      genfeedOrganization: { id: 'org_genfeed' },
    });

    await service.findPublicArticleBySlug('shared-slug');
    await service.findPublicArticleBySlug('other-slug');

    expect(organizationLookups).toEqual([
      { isDeleted: false, slug: 'genfeedai' },
    ]);
    const hostFilter = {
      OR: [
        { organizationId: 'org_genfeed' },
        { brand: { is: { isDeleted: false, scope: 'PUBLIC' } } },
      ],
    };
    expect(reads.map((read) => read.where)).toEqual([
      expect.objectContaining({
        AND: [hostFilter],
        slug: 'shared-slug',
        status: 'PUBLISHED',
      }),
      expect.objectContaining({
        AND: [hostFilter],
        slug: 'other-slug',
      }),
    ]);
  });

  it('serves the configured organization id without a slug lookup, so a rename cannot unpublish the site', async () => {
    const { organizationLookups, service } = buildService({
      genfeedOrganization: null,
      publicArticlesOrganizationId: ' org_renamed ',
    });

    await expect(
      service.publicArticleScope.buildWhere(),
    ).resolves.toMatchObject({
      AND: [{ OR: [{ organizationId: 'org_renamed' }, expect.anything()] }],
    });
    await expect(
      service.publicArticleScope.isHostedOrganization('org_renamed'),
    ).resolves.toBe(true);
    await expect(
      service.publicArticleScope.isHostedOrganization('org_customer'),
    ).resolves.toBe(false);
    expect(organizationLookups).toEqual([]);
  });

  it('serves only public brands when the Genfeed organization cannot be resolved', async () => {
    const { service } = buildService({ genfeedOrganization: null });

    await expect(
      service.publicArticleScope.buildWhere(),
    ).resolves.toMatchObject({
      AND: [
        {
          OR: [
            { organizationId: { in: [] } },
            { brand: { is: { isDeleted: false, scope: 'PUBLIC' } } },
          ],
        },
      ],
    });
    await expect(
      service.publicArticleScope.isHostedOrganization('org_customer'),
    ).resolves.toBe(false);
  });

  it.each([
    [
      'a public brand at its handle',
      {
        brand: { isDeleted: false, scope: 'PUBLIC', slug: 'shayla' },
        organizationId: 'org_customer',
      },
      'shayla',
    ],
    [
      "Genfeed's private-brand article at @genfeedai",
      {
        brand: { isDeleted: false, scope: 'PRIVATE', slug: 'internal' },
        organizationId: 'org_genfeed',
      },
      'genfeedai',
    ],
    [
      'no customer article whose brand is private',
      {
        brand: { isDeleted: false, scope: 'PRIVATE', slug: 'acme' },
        organizationId: 'org_customer',
      },
      null,
    ],
    ['no missing article', null, null],
  ])(
    'resolves the public handle of %s',
    async (_label, storedArticle, handle) => {
      const { service } = buildService({
        genfeedOrganization: { id: 'org_genfeed' },
        storedArticle,
      });

      await expect(
        service.publicArticleScope.resolveHandle('article_1', 'org_customer'),
      ).resolves.toBe(handle);
    },
  );

  it('looks the article host up inside the owning organization', async () => {
    const { reads, service } = buildService({
      genfeedOrganization: { id: 'org_genfeed' },
      storedArticle: { id: 'article_1', organizationId: 'org_customer' },
    });

    await service.publicArticleScope.resolveHandle('article_1', 'org_customer');

    expect(reads).toHaveLength(1);
    expect(reads[0].where).toEqual({
      id: 'article_1',
      isDeleted: false,
      organizationId: 'org_customer',
    });
  });

  it('busts the org list key, the single key, and the articles tag on create', async () => {
    const { invalidatedKeys, invalidatedTags, service } = buildService();

    const dto = {
      category: 'POST',
      content: 'Body',
      label: 'Title',
      summary: '',
    } as unknown as CreateArticleDto;

    await service.createArticle(dto, userId, organizationId, brandId);

    expect(invalidatedKeys).toContainEqual([
      `articles:list:${organizationId}`,
      'articles:single:article_1',
    ]);
    expect(invalidatedTags).toContainEqual(['articles']);
  });

  it('busts the org list key, the single key, and the articles tag on delete', async () => {
    const { invalidatedKeys, invalidatedTags, service } = buildService({
      storedArticle: { id: 'article_2' },
    });

    await service.removeArticle('article_2', userId, organizationId, brandId);

    expect(invalidatedKeys).toContainEqual([
      `articles:list:${organizationId}`,
      'articles:single:article_2',
    ]);
    expect(invalidatedTags).toContainEqual(['articles']);
  });
});
