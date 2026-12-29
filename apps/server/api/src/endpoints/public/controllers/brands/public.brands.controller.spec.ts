vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeCollection: vi.fn((_req, _serializer, data) => data.docs || data),
  serializeSingle: vi.fn((_req, _serializer, data) => data),
}));

import { ArticlesService } from '@api/collections/articles/services/articles.service';
import type { BrandDocument } from '@api/collections/brands/schemas/brand.schema';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { ImagesService } from '@api/collections/images/services/images.service';
import { LinksService } from '@api/collections/links/services/links.service';
import { ReferralsService } from '@api/collections/referrals/services/referrals.service';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { PublicBrandsController } from '@api/endpoints/public/controllers/brands/public.brands.controller';
import { PublicBrandSocialsService } from '@api/endpoints/public/services/public-brand-socials.service';
import { PublicViewsService } from '@api/endpoints/public/services/public-views.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { AssetScope } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

describe('PublicBrandsController', () => {
  const brandId = testId('brand');
  let controller: PublicBrandsController;
  let articlesService: vi.Mocked<ArticlesService>;
  let brandsService: vi.Mocked<BrandsService>;
  let imagesService: vi.Mocked<ImagesService>;
  let linksService: vi.Mocked<LinksService>;
  let referralsService: vi.Mocked<ReferralsService>;
  let videosService: vi.Mocked<VideosService>;

  // Rows come back with the Prisma enum casing ('PUBLIC'), not the TS enum
  // value ('public'). Mocking the TS value hid a production bug where the
  // controller compared a row value against `AssetScope.PUBLIC` after the
  // fetch and always rejected genuinely public brands.
  const PRISMA_SCOPE_PUBLIC = 'PUBLIC';
  const PRISMA_SCOPE_USER = 'USER';

  const mockBrand = {
    id: brandId,
    description: 'A public test brand',
    handle: 'test-brand',
    isDeleted: false,
    logo: brandId,
    name: 'Test Brand',
    organizationId: 'org_profile',
    scope: PRISMA_SCOPE_PUBLIC,
  };

  const mockReq = {} as Request;

  /**
   * Stands in for the database honouring the controller's scope filter.
   * `storedScope` is the value Postgres holds for the row; the filter value the
   * controller supplies is the TS enum ('public'), which BaseService normalizes
   * to the Prisma casing before the query runs. The row is returned only when
   * the two agree — so a controller that drops the scope filter fails here.
   */
  const scopeFilteringFindOne =
    (storedScope: string) =>
    async (filter: Record<string, unknown>): Promise<BrandDocument | null> => {
      const requested = filter.scope;

      if (typeof requested !== 'string') {
        throw new Error('Public brand lookups must constrain scope');
      }

      const normalized = requested.toUpperCase();

      return normalized === storedScope
        ? ({ ...mockBrand, scope: storedScope } as unknown as BrandDocument)
        : null;
    };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PublicBrandsController],
      providers: [
        {
          provide: BrandsService,
          useValue: {
            attachBrandKitAssetRelations: vi.fn(
              async (brands: unknown[]) => brands,
            ),
            findAll: vi.fn(),
            findOne: vi.fn(),
            findOneBySlug: vi.fn(),
          },
        },
        {
          provide: ArticlesService,
          useValue: {
            publicArticleScope: {
              buildWhere: vi.fn(async () => ({
                organizationId: 'genfeed-org',
                publishedAt: { lte: new Date() },
                status: 'PUBLISHED',
              })),
            },
            findAll: vi.fn(),
          },
        },
        { provide: ImagesService, useValue: { findAll: vi.fn() } },
        { provide: LinksService, useValue: { findAll: vi.fn() } },
        {
          provide: ReferralsService,
          useValue: { findPublicCode: vi.fn() },
        },
        { provide: VideosService, useValue: { findAll: vi.fn() } },
        { provide: LoggerService, useValue: { error: vi.fn(), log: vi.fn() } },
        {
          provide: PublicViewsService,
          useValue: { record: vi.fn().mockResolvedValue(12) },
        },
        {
          provide: PublicBrandSocialsService,
          useValue: {
            attach: async (brand: object) =>
              Object.assign(brand, {
                socials: [
                  {
                    handle: 'itsshaylamonroe',
                    platform: 'instagram',
                    url: 'https://www.instagram.com/itsshaylamonroe',
                  },
                ],
              }),
          },
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<PublicBrandsController>(PublicBrandsController);
    articlesService = module.get(ArticlesService);
    brandsService = module.get(BrandsService);
    imagesService = module.get(ImagesService);
    linksService = module.get(LinksService);
    referralsService = module.get(ReferralsService);
    videosService = module.get(VideosService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('findPublicBrands', () => {
    it('applies the requested limit as the page size', async () => {
      brandsService.findAll.mockResolvedValue({ docs: [mockBrand] } as never);

      const brands = await controller.findPublicBrands(mockReq, undefined, '3');
      expect(brands).toEqual([mockBrand]);

      expect(brandsService.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ isDeleted: false }),
        }),
        expect.objectContaining({ limit: 3, page: 1, pagination: true }),
      );
    });

    it('caps the limit at 100 and falls back to 10 for junk input', async () => {
      brandsService.findAll.mockResolvedValue({ docs: [] } as never);

      const capped = await controller.findPublicBrands(
        mockReq,
        undefined,
        '5000',
      );
      expect(capped).toEqual([]);
      const junk = await controller.findPublicBrands(mockReq, undefined, 'abc');
      expect(junk).toEqual([]);

      expect(brandsService.findAll).toHaveBeenNthCalledWith(
        1,
        expect.anything(),
        expect.objectContaining({ limit: 100 }),
      );
      expect(brandsService.findAll).toHaveBeenNthCalledWith(
        2,
        expect.anything(),
        expect.objectContaining({ limit: 10 }),
      );
    });
  });

  describe('findPublicBrands pages', () => {
    it.each([
      ['2', 2],
      [undefined, 1],
      ['0', 1],
      ['abc', 1],
    ])('reads page %j as page %i', async (page, expected) => {
      brandsService.findAll.mockResolvedValue({ docs: [] } as never);

      await controller.findPublicBrands(mockReq, undefined, '24', page);

      const options = brandsService.findAll.mock.calls[0][1] as {
        page?: number;
      };
      expect(options.page).toBe(expected);
    });
  });

  describe('findPublicBrands order', () => {
    it.each([
      ['highlighted', [{ isHighlighted: 'desc' }, { createdAt: 'desc' }]],
      [undefined, { createdAt: -1 }],
      ['views', { createdAt: -1 }],
    ])('orders sortBy %j by %j', async (sortBy, expected) => {
      brandsService.findAll.mockResolvedValue({ docs: [] } as never);

      await controller.findPublicBrands(mockReq, undefined, '24', '1', sortBy);

      const aggregate = brandsService.findAll.mock.calls[0][0] as {
        orderBy?: unknown;
      };
      expect(aggregate.orderBy).toEqual(expected);
    });
  });

  describe('findPublicBrands assets', () => {
    it('attaches assets once per organization', async () => {
      brandsService.findAll.mockResolvedValue({
        docs: [
          { ...mockBrand, id: 'b1' },
          { ...mockBrand, id: 'b2' },
          { ...mockBrand, id: 'b3', organizationId: 'org_other' },
        ],
      } as never);

      const brands = await controller.findPublicBrands(mockReq);
      expect(brands).toEqual([
        expect.objectContaining({ id: 'b1' }),
        expect.objectContaining({ id: 'b2' }),
        expect.objectContaining({ id: 'b3' }),
      ]);

      expect(brandsService.attachBrandKitAssetRelations).toHaveBeenCalledTimes(
        2,
      );
      expect(brandsService.attachBrandKitAssetRelations).toHaveBeenCalledWith(
        [
          expect.objectContaining({ id: 'b1' }),
          expect.objectContaining({ id: 'b2' }),
        ],
        'org_profile',
      );
    });
  });

  describe('findBySlug cache', () => {
    const cacheOptions = Reflect.getMetadata(
      'cache',
      PublicBrandsController.prototype.findOneBySlug,
    ) as {
      condition: (result: unknown) => boolean;
      keyGenerator: (request: Request) => string;
    };
    const requestWithSlug = (slug?: unknown) =>
      ({ query: { slug } }) as unknown as Request;

    it('uses one cache key for every casing of a slug', () => {
      const keys = [
        'northwindstudio',
        'NorthwindStudio',
        'NORTHWINDSTUDIO',
      ].map((slug) => cacheOptions.keyGenerator(requestWithSlug(slug)));

      expect(new Set(keys)).toEqual(
        new Set(['public:brand:slug:northwindstudio']),
      );
    });

    it('does not throw when the slug is missing', () => {
      expect(cacheOptions.keyGenerator(requestWithSlug())).toBe(
        'public:brand:slug:',
      );
    });

    it('stores a found brand', () => {
      expect(cacheOptions.condition({ data: { id: 'b1' } })).toBe(true);
    });

    it('never stores a miss', () => {
      expect(
        cacheOptions.condition({ data: null, message: 'Brand not found' }),
      ).toBe(false);
      expect(
        cacheOptions.condition({ data: null, message: 'No slug provided' }),
      ).toBe(false);
    });
  });

  describe('findBySlug', () => {
    it('queries an exact case-insensitive slug and excludes deleted brands', async () => {
      brandsService.findOneBySlug.mockResolvedValue(
        mockBrand as unknown as BrandDocument,
      );

      const result = await controller.findOneBySlug(mockReq, 'test-brand');

      expect(result).toEqual(mockBrand);
      expect(brandsService.findOneBySlug).toHaveBeenCalledWith({
        slug: { equals: 'test-brand', mode: 'insensitive' },
        isDeleted: false,
        scope: AssetScope.PUBLIC,
      });
    });

    it('resolves the brand logo and banner assets before serializing', async () => {
      const logo = { cdnUrl: 'https://cdn.genfeed.ai/logos/asset_1', id: 'a1' };
      brandsService.findOneBySlug.mockResolvedValue({
        ...mockBrand,
      } as unknown as BrandDocument);
      brandsService.attachBrandKitAssetRelations.mockImplementation(
        async (brands) => {
          for (const brand of brands) {
            brand.logo = logo as never;
          }
          return brands;
        },
      );

      const result = await controller.findOneBySlug(mockReq, 'test-brand');

      expect(brandsService.attachBrandKitAssetRelations).toHaveBeenCalledWith(
        [expect.objectContaining({ id: brandId })],
        'org_profile',
      );
      expect(result).toMatchObject({ logo });
    });

    it('lists the connected socials as profile links', async () => {
      brandsService.findOneBySlug.mockResolvedValue({
        ...mockBrand,
      } as unknown as BrandDocument);

      const result = await controller.findOneBySlug(mockReq, 'test-brand');

      expect(result).toMatchObject({
        socials: [
          {
            handle: 'itsshaylamonroe',
            platform: 'instagram',
            url: 'https://www.instagram.com/itsshaylamonroe',
          },
        ],
      });
    });

    it('returns a brand stored with the PUBLIC scope value', async () => {
      brandsService.findOneBySlug.mockImplementation(
        scopeFilteringFindOne(PRISMA_SCOPE_PUBLIC),
      );

      const result = await controller.findOneBySlug(mockReq, 'test-brand');

      expect(result).toEqual(mockBrand);
    });

    it('returns not found for a brand stored with the USER scope value', async () => {
      brandsService.findOneBySlug.mockImplementation(
        scopeFilteringFindOne(PRISMA_SCOPE_USER),
      );

      const result = await controller.findOneBySlug(mockReq, 'test-brand');

      expect(result).toMatchObject({ data: null });
    });

    it('should return not found message for non-existent brand', async () => {
      brandsService.findOneBySlug.mockResolvedValue(null);

      const result = await controller.findOneBySlug(mockReq, 'nonexistent');

      expect(result).toMatchObject({ data: null });
    });
  });

  describe('findOne', () => {
    it('resolves the brand assets for a public brand lookup by id', async () => {
      brandsService.findOne.mockResolvedValue({
        ...mockBrand,
      } as unknown as BrandDocument);

      const brand = await controller.findOne(mockReq, brandId);
      expect(brand).toMatchObject({ id: brandId, scope: PRISMA_SCOPE_PUBLIC });

      expect(brandsService.attachBrandKitAssetRelations).toHaveBeenCalledWith(
        [expect.objectContaining({ id: brandId })],
        'org_profile',
      );
    });

    it('constrains scope in the query and serializes a PUBLIC brand row', async () => {
      brandsService.findOne.mockResolvedValue(
        mockBrand as unknown as BrandDocument,
      );

      const result = await controller.findOne(mockReq, brandId);

      expect(brandsService.findOne).toHaveBeenCalledWith({
        id: brandId,
        isDeleted: false,
        scope: AssetScope.PUBLIC,
      });
      expect(result).toEqual(mockBrand);
    });

    it('returns not found for a brand stored with the USER scope value', async () => {
      brandsService.findOne.mockImplementation(
        scopeFilteringFindOne(PRISMA_SCOPE_USER),
      );

      const result = await controller.findOne(mockReq, brandId);

      expect(result).toMatchObject({ data: null });
    });

    it('rejects a malformed brand id before querying', async () => {
      const result = await controller.findOne(mockReq, 'not-an-id');

      expect(brandsService.findOne).not.toHaveBeenCalled();
      expect(result).toMatchObject({ data: null });
    });
  });

  describe('findBrandReferral', () => {
    it('returns the code of the public brand owner organization', async () => {
      brandsService.findOne.mockResolvedValue({
        ...mockBrand,
        organizationId: 'org_profile',
        userId: 'user_owner',
      } as unknown as BrandDocument);
      referralsService.findPublicCode.mockResolvedValue('owner2345xyz');

      await expect(controller.findBrandReferral(brandId)).resolves.toEqual({
        data: { code: 'owner2345xyz' },
      });

      expect(brandsService.findOne).toHaveBeenCalledWith(
        { id: brandId, isDeleted: false, scope: AssetScope.PUBLIC },
        'none',
      );
      expect(referralsService.findPublicCode).toHaveBeenCalledWith({
        organizationId: 'org_profile',
        userId: 'user_owner',
      });
    });

    it('returns no code for a brand that is not public', async () => {
      brandsService.findOne.mockResolvedValue(null);

      await expect(controller.findBrandReferral(brandId)).resolves.toEqual({
        data: { code: null },
      });
      expect(referralsService.findPublicCode).not.toHaveBeenCalled();
    });

    it('rejects a malformed brand id before querying', async () => {
      await expect(controller.findBrandReferral('not an id')).resolves.toEqual({
        data: { code: null },
      });
      expect(brandsService.findOne).not.toHaveBeenCalled();
    });
  });

  describe('findBrandArticles', () => {
    it('queries public brand articles with persisted status values', async () => {
      brandsService.findOne.mockResolvedValue(
        mockBrand as unknown as BrandDocument,
      );
      articlesService.findAll.mockResolvedValue({
        docs: [],
        totalDocs: 0,
      } as never);

      const articles = await controller.findBrandArticles(brandId, mockReq);
      expect(articles).toEqual([]);

      expect(articlesService.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            brandId,
            isDeleted: false,
            organizationId: 'genfeed-org',
            publishedAt: { lte: expect.any(Date) },
            scope: AssetScope.PUBLIC,
            status: 'PUBLISHED',
          }),
        }),
        expect.any(Object),
      );
    });
  });

  describe('paged public brand listings', () => {
    it.each([
      'findBrandVideos',
      'findBrandImages',
      'findBrandArticles',
    ] as const)('%s rejects a malformed brand id', async (method) => {
      const result = await controller[method]('not-an-id', mockReq);

      expect(result).toEqual({
        data: [],
        message: 'Invalid brand ID format',
        pagination: null,
      });
    });

    it.each([
      'findBrandVideos',
      'findBrandImages',
      'findBrandArticles',
    ] as const)('%s reports a brand that is not public', async (method) => {
      brandsService.findOne.mockResolvedValue(null);

      const result = await controller[method](brandId, mockReq);

      expect(result).toEqual({
        data: [],
        message: 'Brand not found',
        pagination: null,
      });
    });
  });

  describe('public brand asset filters', () => {
    it('uses brandId for links, videos, images, and articles', async () => {
      brandsService.findOne.mockResolvedValue(
        mockBrand as unknown as BrandDocument,
      );
      linksService.findAll.mockResolvedValue({ docs: [] } as never);
      videosService.findAll.mockResolvedValue({ docs: [] } as never);
      imagesService.findAll.mockResolvedValue({ docs: [] } as never);
      articlesService.findAll.mockResolvedValue({ docs: [] } as never);

      const links = await controller.findBrandLinks(mockReq, brandId);
      expect(links).toEqual([]);
      // Link has neither `scope` nor `type`; Prisma rejects unknown arguments.
      expect(linksService.findAll).toHaveBeenCalledWith(
        {
          orderBy: { category: 1, createdAt: -1 },
          where: { brandId, isDeleted: false },
        },
        expect.any(Object),
      );
      await controller.findBrandVideos(brandId, mockReq);
      await controller.findBrandImages(brandId, mockReq);
      await controller.findBrandArticles(brandId, mockReq);

      expect(videosService.findAll).toHaveBeenCalledWith(
        {
          orderBy: { createdAt: -1, id: -1 },
          where: expect.objectContaining({ category: 'VIDEO' }),
        },
        expect.any(Object),
      );
      expect(imagesService.findAll).toHaveBeenCalledWith(
        {
          orderBy: { createdAt: -1, id: -1 },
          where: expect.objectContaining({ category: 'IMAGE' }),
        },
        expect.any(Object),
      );

      for (const findAll of [
        linksService.findAll,
        videosService.findAll,
        imagesService.findAll,
        articlesService.findAll,
      ]) {
        expect(findAll).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ brandId }),
          }),
          expect.any(Object),
        );
        expect(findAll).not.toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ brand: expect.anything() }),
          }),
          expect.any(Object),
        );
      }
    });
  });
});
