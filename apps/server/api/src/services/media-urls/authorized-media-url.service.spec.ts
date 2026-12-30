import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isCloudDeployment } from '@genfeedai/config';
import type { MediaDeliverySource } from '@genfeedai/contracts/interfaces';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { getTenantContext } from '@libs/prisma/tenant-context';
import { Test } from '@nestjs/testing';
import * as Sentry from '@sentry/nestjs';

vi.mock('@sentry/nestjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/nestjs')>()),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: vi.fn(() => true),
}));

const organizationId = testId('org', 1);
const userId = testId('user', 1);
const ingredientId = testId('ingredient', 1);
const scope = { organizationId, userId };
const source: MediaDeliverySource = {
  brandId: null,
  category: 'IMAGE',
  fileSize: 100,
  generationCompletedAt: null,
  id: ingredientId,
  isPublic: false,
  metadataId: testId('metadata', 1),
  mimeType: 'image/png',
  organizationId,
  s3Key: 'ingredients/images/a?b#c%2F.png',
  scope: 'USER',
  userId,
  version: 1,
};

type FakeRow = Record<string, unknown>;

/** Evaluates the subset of a Prisma `where` the media reads use. */
function matchesWhere(row: FakeRow, where: FakeRow): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (key === 'OR') {
      return (expected as FakeRow[]).some((arm) => matchesWhere(row, arm));
    }
    if (expected === null || typeof expected !== 'object') {
      return (row[key] ?? null) === expected;
    }
    if ('in' in expected) {
      return (expected.in as unknown[]).includes(row[key]);
    }
    if ('some' in expected) {
      return ((row[key] ?? []) as FakeRow[]).some((item) =>
        matchesWhere(item, expected.some as FakeRow),
      );
    }
    return matchesWhere((row[key] ?? {}) as FakeRow, expected as FakeRow);
  });
}

async function setup() {
  const prisma = {
    asset: { findMany: vi.fn().mockResolvedValue([]) },
    brand: { findMany: vi.fn().mockResolvedValue([]) },
    post: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    ingredient: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([source]),
    },
    personaGrant: { findMany: vi.fn().mockResolvedValue([]) },
    mediaDeliveryVariant: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
    },
  };
  const config = {
    isAuthorizedMediaDeliveryEnabled: true,
    isCdnSigningEnabled: true,
    mediaUrlConfig: { signing: { ttlSeconds: 900 } },
  };
  const urls = {
    buildUrl: vi.fn(
      (key: string) =>
        `https://media.example/${encodeURIComponent(key)}?signed=1`,
    ),
  };
  const logger = { error: vi.fn(), warn: vi.fn() };
  const module = await Test.createTestingModule({
    providers: [
      AuthorizedMediaUrlService,
      { provide: PrismaService, useValue: prisma },
      { provide: ConfigService, useValue: config },
      { provide: MediaUrlService, useValue: urls },
      { provide: LoggerService, useValue: logger },
    ],
  }).compile();
  return {
    service: module.get(AuthorizedMediaUrlService),
    prisma,
    urls,
    config,
    logger,
  };
}

describe('AuthorizedMediaUrlService', () => {
  describe('findStoredMedia', () => {
    const upload = {
      id: 'upload-1',
      isDeleted: false,
      organizationId,
      s3Key: 'ingredients/images/stored-file',
    };
    async function find(rows: FakeRow[], id: string, objectKey?: string) {
      const { prisma, service } = await setup();
      prisma.ingredient.findMany.mockImplementation(async ({ where }) =>
        rows.filter((row) => matchesWhere(row, where)),
      );
      prisma.ingredient.findFirst.mockImplementation(
        async ({ where }) =>
          rows.find((row) => matchesWhere(row, where)) ?? null,
      );
      return service.findStoredMedia(organizationId, id, objectKey);
    }

    it('finds an upload by its id and by the key of its file', async () => {
      const found = { id: 'upload-1', objectKey: upload.s3Key };

      await expect(find([upload], 'upload-1')).resolves.toEqual(found);
      await expect(
        find([upload], 'stored-file', upload.s3Key),
      ).resolves.toEqual(found);
    });

    it('prefers the asset whose id is the name in the link', async () => {
      const generated = { ...upload, id: 'stored-file', s3Key: 'other' };

      await expect(
        find([upload, generated], 'stored-file', upload.s3Key),
      ).resolves.toEqual({ id: 'stored-file', objectKey: 'other' });
    });

    it.each([{ organizationId: 'org-other' }, { isDeleted: true }])(
      'finds nothing for %o',
      async (change) => {
        await expect(
          find([{ ...upload, ...change }], 'upload-1', upload.s3Key),
        ).resolves.toBeNull();
      },
    );
  });

  it('projects assets only from canonical organization-bound stored keys', async () => {
    const { service, prisma, urls } = await setup();
    prisma.asset.findMany.mockResolvedValue([
      {
        id: 'asset-1',
        cloudObjectKey: 'assets/images/ space ?#%2F.png ',
        parentBrandId: null,
        userId,
      },
    ] as never);
    const result = await service.projectAssets(scope, ['asset-1']);
    expect(prisma.asset.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: { in: ['asset-1'] },
          parentOrgId: organizationId,
          isDeleted: false,
        },
      }),
    );
    expect(urls.buildUrl).toHaveBeenCalledWith(
      'assets/images/ space ?#%2F.png ',
    );
    expect(result[0].url).toContain('signed=1');
  });
  it('does not turn arbitrary asset provider URLs into grants', async () => {
    const { service, prisma, urls } = await setup();
    prisma.asset.findMany.mockResolvedValue([
      {
        id: 'asset-1',
        cloudObjectKey: 'https://provider.test/original',
        parentBrandId: null,
        userId,
      },
    ] as never);
    expect(await service.projectAssets(scope, ['asset-1'])).toEqual([
      { assetId: 'asset-1', url: null },
    ]);
    expect(urls.buildUrl).not.toHaveBeenCalled();
  });
  it('mints server asset URLs for the organization, only from plain stored keys', async () => {
    const { service, prisma, urls } = await setup();
    prisma.asset.findMany.mockResolvedValue([
      { id: 'asset-1', cloudObjectKey: 'references/asset-1 ?#.png' },
      { id: 'asset-2', cloudObjectKey: 'https://provider.test/original' },
      { id: 'asset-3', cloudObjectKey: null },
      { id: 'asset-4', cloudObjectKey: 'references/../escape' },
    ] as never);
    const result = await service.issueServerAssetUrls(organizationId, [
      'asset-1',
      'asset-2',
      'asset-3',
      'asset-4',
    ]);
    expect(prisma.asset.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: { in: ['asset-1', 'asset-2', 'asset-3', 'asset-4'] },
          parentOrgId: organizationId,
          isDeleted: false,
        },
      }),
    );
    expect([...result.keys()]).toEqual(['asset-1']);
    expect(urls.buildUrl).toHaveBeenCalledTimes(1);
    expect(urls.buildUrl).toHaveBeenCalledWith('references/asset-1 ?#.png');
  });
  it('mints no server asset URL without an organization or when signing is unavailable', async () => {
    const { service, prisma, config } = await setup();
    await expect(service.issueServerAssetUrls('', ['asset-1'])).rejects.toThrow(
      'organization is required',
    );
    prisma.asset.findMany.mockResolvedValue([
      { id: 'asset-1', cloudObjectKey: 'references/asset-1' },
    ] as never);
    config.isCdnSigningEnabled = false;
    await expect(
      service.issueServerAssetUrls(organizationId, ['asset-1']),
    ).rejects.toThrow('signing is unavailable');
  });
  it('signs a brand logo for the brand identity of any brand the member can open', async () => {
    const { service, prisma, urls } = await setup();
    prisma.asset.findMany.mockResolvedValue([
      {
        id: 'asset-1',
        category: 'LOGO',
        cloudObjectKey: 'logos/asset-1.png',
        parentBrandId: testId('brand', 2),
        parentType: 'BRAND',
        userId: null,
      },
    ] as never);
    const [logo] = await service.projectAssets(
      { ...scope, brandId: testId('brand', 1) },
      ['asset-1'],
    );
    expect(urls.buildUrl).toHaveBeenCalledWith('logos/asset-1.png');
    expect(logo.url).toContain('signed=1');
  });

  it('signs a brand logo stored without a key at its default folder key', async () => {
    const { service, prisma, urls } = await setup();
    prisma.asset.findMany.mockResolvedValue([
      {
        id: 'asset-1',
        category: 'LOGO',
        cloudObjectKey: null,
        parentBrandId: testId('brand', 2),
        parentType: 'BRAND',
        userId: null,
      },
    ] as never);
    const [logo] = await service.projectAssets(scope, ['asset-1']);
    expect(urls.buildUrl).toHaveBeenCalledWith('logos/asset-1');
    expect(logo.url).toContain('signed=1');
  });

  it('signs the logo and banner of a public brand for an anonymous visitor', async () => {
    const { service, prisma } = await setup();
    const brandId = testId('brand', 3);
    prisma.asset.findMany.mockResolvedValue([
      {
        id: 'logo-1',
        category: 'LOGO',
        cloudObjectKey: null,
        parentBrandId: brandId,
      },
      {
        id: 'banner-1',
        category: 'BANNER',
        cloudObjectKey: 'banners/banner-1.png',
        parentBrandId: brandId,
      },
    ] as never);
    prisma.brand.findMany.mockResolvedValue([
      { id: brandId, organizationId },
    ] as never);

    expect(
      await service.projectPublicBrandAssets(['logo-1', 'banner-1']),
    ).toEqual([
      {
        assetId: 'logo-1',
        url: 'https://media.example/logos%2Flogo-1?signed=1',
      },
      {
        assetId: 'banner-1',
        url: 'https://media.example/banners%2Fbanner-1.png?signed=1',
      },
    ]);
  });

  it('withholds a logo whose brand is not public and anything that is not brand identity', async () => {
    const { service, prisma } = await setup();
    prisma.asset.findMany.mockResolvedValue([
      {
        id: 'logo-private',
        category: 'LOGO',
        cloudObjectKey: 'logos/logo-private',
        parentBrandId: testId('brand', 4),
      },
    ] as never);
    prisma.brand.findMany.mockResolvedValue([]);

    expect(
      await service.projectPublicBrandAssets(['logo-private', 'reference-1']),
    ).toEqual([
      { assetId: 'logo-private', url: null },
      { assetId: 'reference-1', url: null },
    ]);
  });

  beforeEach(() => vi.mocked(isCloudDeployment).mockReturnValue(true));

  it('mints original grants from the exact stored key using existing TTL', async () => {
    const { service, prisma, urls } = await setup();
    const start = Date.now();
    const grant = await service.issueOriginal(scope, ingredientId);
    expect(urls.buildUrl).toHaveBeenCalledWith(source.s3Key);
    expect(Date.parse(grant.expiresAt as string)).toBeGreaterThanOrEqual(
      start + 900_000,
    );
    expect(prisma.ingredient.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [ingredientId] }, isDeleted: false, organizationId },
      }),
    );
  });

  it('rejects foreign, deleted/missing and private-user records before signing', async () => {
    for (const record of [
      undefined,
      { ...source, organizationId: testId('org', 2) },
      { ...source, userId: testId('user', 2) },
    ]) {
      const { service, prisma, urls } = await setup();
      prisma.ingredient.findMany.mockResolvedValue(record ? [record] : []);
      await expect(service.issueOriginal(scope, ingredientId)).rejects.toThrow(
        'unavailable',
      );
      expect(urls.buildUrl).not.toHaveBeenCalled();
    }
  });

  it('signs the stored original as the preview of every organization', async () => {
    const { service, urls } = await setup();
    expect(
      (await service.projectIngredients(scope, [ingredientId]))[0].grant,
    ).toMatchObject({ state: 'READY', purpose: 'preview' });
    expect(urls.buildUrl).toHaveBeenCalledWith(source.s3Key);
  });

  it('gives no preview URL to a file the retention sweep deleted (#9975)', async () => {
    const { service, prisma, urls } = await setup();
    prisma.ingredient.findMany.mockResolvedValue([
      { ...source, storageExpiredAt: new Date('2026-11-24T09:10:00Z') },
    ]);

    const [projection] = await service.projectIngredients(scope, [
      ingredientId,
    ]);

    expect(projection.grant).toMatchObject({
      purpose: 'preview',
      state: 'FAILED',
      url: null,
    });
    expect(urls.buildUrl).not.toHaveBeenCalled();
  });

  it('has no unsigned fallback when signing is unavailable', async () => {
    const { service, config, urls } = await setup();
    config.isCdnSigningEnabled = false;
    await expect(service.issueOriginal(scope, ingredientId)).rejects.toThrow(
      'signing is unavailable',
    );
    expect(urls.buildUrl).not.toHaveBeenCalled();
  });

  it('publishes originals internally from the exact stored key', async () => {
    const { service } = await setup();
    const urls = await service.issueServerPublish(organizationId, [
      ingredientId,
    ]);
    expect(urls.get(ingredientId)).toContain('signed=1');
  });

  describe('a Library asset deleted while posts use it', () => {
    const usedByLivePost = {
      ...source,
      isDeleted: true,
      postLinks: [{ organizationId, post: { isDeleted: false } }],
      storagePurgedAt: null,
    };

    async function setupWith(row: FakeRow) {
      const context = await setup();
      context.prisma.ingredient.findMany.mockImplementation((async ({
        where,
      }: {
        where: FakeRow;
      }) => (matchesWhere(row, where) ? [row] : [])) as never);
      return context;
    }

    it('still issues the file for publishing', async () => {
      const { service } = await setupWith(usedByLivePost);
      const urls = await service.issuePostPublish(organizationId, [
        ingredientId,
      ]);
      expect(urls.get(ingredientId)).toContain('signed=1');
    });

    it('still previews it on the post', async () => {
      const { service } = await setupWith(usedByLivePost);
      const [projection] = await service.projectIngredients(scope, [
        ingredientId,
      ]);
      expect(projection?.grant.state).toBe('READY');
    });

    it('refuses it for generation, execution and original download', async () => {
      const { service } = await setupWith(usedByLivePost);
      await expect(
        service.issueExecutionUrls(scope, [ingredientId]),
      ).rejects.toThrow('Media is unavailable');
      await expect(
        service.issueServerPublish(organizationId, [ingredientId]),
      ).rejects.toThrow('Publication media is unavailable');
      await expect(service.issueOriginal(scope, ingredientId)).rejects.toThrow(
        'unavailable',
      );
      expect(await service.readSources(organizationId, [ingredientId])).toEqual(
        [],
      );
    });

    it.each([
      ['no post uses it', { postLinks: [] }],
      [
        'its only post is deleted',
        { postLinks: [{ organizationId, post: { isDeleted: true } }] },
      ],
      ['its file was purged', { storagePurgedAt: new Date() }],
      [
        'it belongs to another organization',
        { organizationId: testId('org', 2) },
      ],
    ])('refuses to publish or preview it when %s', async (_name, override) => {
      const { service } = await setupWith({ ...usedByLivePost, ...override });
      await expect(
        service.issuePostPublish(organizationId, [ingredientId]),
      ).rejects.toThrow('Publication media is unavailable');
      expect(await service.projectIngredients(scope, [ingredientId])).toEqual(
        [],
      );
    });

    it('issues a deleted cover image only while a live post names it', async () => {
      const { prisma, service } = await setupWith({
        ...usedByLivePost,
        postLinks: [],
      });
      prisma.post.findFirst.mockResolvedValueOnce({ id: 'post-1' } as never);
      const urls = await service.issuePostPublish(organizationId, [
        ingredientId,
      ]);
      expect(urls.get(ingredientId)).toContain('signed=1');
    });
  });

  it('mints execution URLs for the organization own media from the exact stored key', async () => {
    const { service, prisma, urls } = await setup();
    const result = await service.issueExecutionUrls(scope, [
      ingredientId,
      ingredientId,
    ]);
    expect([...result.keys()]).toEqual([ingredientId]);
    expect(urls.buildUrl).toHaveBeenCalledWith(source.s3Key);
    expect(prisma.ingredient.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [ingredientId] }, isDeleted: false, organizationId },
      }),
    );
    expect(prisma.personaGrant.findMany).not.toHaveBeenCalled();
  });

  it('falls back to an actively granted character image and fails the whole call for any other id', async () => {
    const { service, prisma, urls } = await setup();
    const grantedId = testId('ingredient', 7);
    const foreign = {
      ...source,
      id: grantedId,
      organizationId: testId('org', 9),
    };
    prisma.ingredient.findMany.mockImplementation((async (args: {
      where: { organizationId: string };
    }) =>
      args.where.organizationId === organizationId
        ? [source]
        : [foreign]) as never);
    prisma.personaGrant.findMany.mockResolvedValue([
      {
        availabilityMode: 'ALL_BRANDS',
        availableBrandIds: [],
        ownerOrganizationId: foreign.organizationId,
        persona: {
          avatarIngredientId: grantedId,
          organizationId: foreign.organizationId,
          references: [],
        },
      },
    ] as never);
    const brandScope = { ...scope, brandId: testId('brand', 3) };

    const result = await service.issueExecutionUrls(brandScope, [
      ingredientId,
      grantedId,
    ]);
    expect([...result.keys()].sort()).toEqual([ingredientId, grantedId].sort());

    // A revoked grant leaves the id unresolved: no URL for any id is returned.
    prisma.personaGrant.findMany.mockResolvedValue([]);
    urls.buildUrl.mockClear();
    await expect(
      service.issueExecutionUrls(brandScope, [ingredientId, grantedId]),
    ).rejects.toThrow('Media is unavailable');
    // Without a brand there is no grant fallback at all.
    await expect(
      service.issueExecutionUrls(scope, [ingredientId, grantedId]),
    ).rejects.toThrow('Media is unavailable');
  });

  it('preserves self-hosted unrestricted access and requires consent for public bytes', async () => {
    const { service } = await setup();
    vi.mocked(isCloudDeployment).mockReturnValue(false);
    expect((await service.issueOriginal(scope, ingredientId)).state).toBe(
      'READY',
    );
    await expect(
      service.issuePublicDerivative(scope, ingredientId, 'public-share'),
    ).rejects.toThrow('permission');
  });

  describe('per-item safety', () => {
    const brokenSource = {
      ...source,
      id: testId('ingredient', 2),
      s3Key: null,
    };
    beforeEach(() => {
      vi.mocked(Sentry.captureException).mockClear();
      vi.mocked(Sentry.captureMessage).mockClear();
    });

    it('degrades an item whose signer throws without failing the batch', async () => {
      const { service, prisma, urls, logger } = await setup();
      prisma.ingredient.findMany.mockResolvedValue([source, brokenSource]);
      urls.buildUrl.mockImplementationOnce(() => {
        throw new Error('signer exploded');
      });
      const result = await service.projectIngredients(scope, [
        ingredientId,
        brokenSource.id,
      ]);
      expect(result.map((entry) => entry.grant.state)).toEqual([
        'FAILED',
        'FAILED',
      ]);
      expect(Sentry.captureException).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          tags: expect.objectContaining({
            organizationId,
            reason: 'preview',
          }),
        }),
      );
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('keeps items with invalid keys per-item FAILED and out of Sentry', async () => {
      const { service, prisma, logger } = await setup();
      prisma.ingredient.findMany.mockResolvedValue([brokenSource, source]);
      const result = await service.projectIngredients(scope, [
        brokenSource.id,
        ingredientId,
      ]);
      expect(result.map((entry) => entry.grant.state)).toEqual([
        'FAILED',
        'READY',
      ]);
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledOnce();
    });

    it('logs an invalid stored key once per ingredient, however often it is read', async () => {
      const { service, prisma, logger } = await setup();
      prisma.ingredient.findMany.mockResolvedValue([brokenSource, source]);

      for (let poll = 0; poll < 5; poll += 1) {
        await service.projectIngredients(scope, [
          brokenSource.id,
          ingredientId,
        ]);
      }
      expect(logger.warn).toHaveBeenCalledOnce();

      const other = { ...brokenSource, id: testId('ingredient', 3) };
      prisma.ingredient.findMany.mockResolvedValue([other]);
      await service.projectIngredients(scope, [other.id]);
      await service.projectIngredients(scope, [other.id]);
      expect(logger.warn).toHaveBeenCalledTimes(2);
    });

    it('answers a public projection of no ids without a database round trip', async () => {
      const { service, prisma } = await setup();

      expect(await service.projectPublicIngredients([])).toEqual([]);
      expect(prisma.ingredient.findMany).not.toHaveBeenCalled();
      expect(prisma.mediaDeliveryVariant.findMany).not.toHaveBeenCalled();
    });

    it('degrades public derivatives and brand assets per item', async () => {
      const { service, prisma, urls } = await setup();
      urls.buildUrl.mockImplementation(() => {
        throw new Error('signer exploded');
      });
      prisma.asset.findMany.mockResolvedValue([
        { id: 'asset-1', cloudObjectKey: 'assets/images/a.png' },
        { id: 'asset-2', cloudObjectKey: 'assets/images/b.png' },
      ] as never);
      expect(
        await service.projectAssets(scope, ['asset-1', 'asset-2']),
      ).toEqual([
        { assetId: 'asset-1', url: null },
        { assetId: 'asset-2', url: null },
      ]);
      expect(Sentry.captureException).toHaveBeenCalledTimes(2);
    });

    it('reports an enabled issuer without signing once, as a message, not per item', async () => {
      const { service, prisma, config, logger } = await setup();
      Object.defineProperty(config, 'isAuthorizedMediaDeliveryEnabled', {
        configurable: true,
        get: () => {
          throw new Error(
            'Authorized media delivery requires configured CDN signing',
          );
        },
      });
      prisma.ingredient.findMany.mockResolvedValue([source]);
      service.onModuleInit();
      const first = await service.projectIngredients(scope, [ingredientId]);
      await service.projectIngredients(scope, [ingredientId]);
      expect(first[0].grant.state).toBe('FAILED');
      expect(Sentry.captureMessage).toHaveBeenCalledOnce();
      expect(logger.error).toHaveBeenCalledOnce();
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('stays silent at startup when the issuer is correctly configured', async () => {
      const { service } = await setup();
      service.onModuleInit();
      expect(Sentry.captureMessage).not.toHaveBeenCalled();
    });
  });

  describe('granted character media (#6037)', () => {
    const recipientScope = {
      brandId: testId('brand', 2),
      organizationId: testId('org', 2),
      userId: testId('user', 2),
    };
    const ownerOrganizationId = organizationId;
    const grantRow = (overrides: Record<string, unknown> = {}) => ({
      availabilityMode: 'ALL_BRANDS',
      availableBrandIds: [],
      ownerOrganizationId,
      persona: {
        avatarIngredientId: ingredientId,
        organizationId: ownerOrganizationId,
      },
      ...overrides,
    });

    it('serves a granted sheet from the owning organization to the receiving brand', async () => {
      const { service, prisma } = await setup();
      prisma.personaGrant.findMany.mockResolvedValue([grantRow()]);

      const result = await service.projectGrantedCharacterMedia(
        recipientScope,
        [ingredientId],
      );

      expect(prisma.personaGrant.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            recipientOrganizationId: recipientScope.organizationId,
            revokedAt: null,
          }),
        }),
      );
      expect(prisma.ingredient.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: ownerOrganizationId,
          }),
        }),
      );
      expect(result).toHaveLength(1);
      expect(result[0].url).toContain('signed=1');
    });

    it('serves every reference image of a granted character, not only the primary', async () => {
      const { service, prisma } = await setup();
      const sideId = testId('ingredient', 2);
      prisma.personaGrant.findMany.mockResolvedValue([
        grantRow({
          persona: {
            avatarIngredientId: ingredientId,
            organizationId: ownerOrganizationId,
            references: [{ ingredientId: sideId, position: 1 }],
          },
        }),
      ]);

      await service.projectGrantedCharacterMedia(recipientScope, [sideId]);

      expect(prisma.personaGrant.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            persona: {
              is: {
                isDeleted: false,
                OR: [
                  { avatarIngredientId: { in: [sideId] } },
                  { references: { some: { ingredientId: { in: [sideId] } } } },
                ],
              },
            },
          }),
        }),
      );
      // Only the requested reference is read, from the owning organization.
      expect(prisma.ingredient.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: { in: [sideId] },
            organizationId: ownerOrganizationId,
          }),
        }),
      );
    });

    it('serves nothing after revocation, outside the granted brands, or without a brand', async () => {
      const { service, prisma } = await setup();

      prisma.personaGrant.findMany.mockResolvedValue([]);
      await expect(
        service.projectGrantedCharacterMedia(recipientScope, [ingredientId]),
      ).resolves.toEqual([]);

      prisma.personaGrant.findMany.mockResolvedValue([
        grantRow({
          availabilityMode: 'SELECTED_BRANDS',
          availableBrandIds: [testId('brand', 9)],
        }),
      ]);
      await expect(
        service.projectGrantedCharacterMedia(recipientScope, [ingredientId]),
      ).resolves.toEqual([]);
      await expect(
        service.projectGrantedCharacterMedia(
          { organizationId: recipientScope.organizationId, userId },
          [ingredientId],
        ),
      ).resolves.toEqual([]);
      expect(prisma.ingredient.findMany).not.toHaveBeenCalled();
    });
  });
});

describe('AuthorizedMediaUrlService thread participants (#9962)', () => {
  const owner = testId('user', 7);
  const collaborator = testId('user', 8);
  const stranger = testId('user', 9);
  const threadScope = {
    organizationId,
    participantUserIds: [owner, collaborator],
    userId: collaborator,
  };

  it("grants a participant's private image to a member viewing the thread", async () => {
    const { service, prisma } = await setup();
    prisma.ingredient.findMany.mockResolvedValue([
      { ...source, userId: owner },
    ]);
    const [projection] = await service.projectIngredients(threadScope, [
      ingredientId,
    ]);
    expect(projection.ingredientId).toBe(ingredientId);
    expect(projection.grant.url).toContain('signed=1');
  });

  it("withholds a non-participant's private image from the same view", async () => {
    const { service, prisma } = await setup();
    prisma.ingredient.findMany.mockResolvedValue([
      { ...source, userId: stranger },
    ]);
    expect(
      await service.projectIngredients(threadScope, [ingredientId]),
    ).toEqual([]);
  });

  it('does not grant a participant the media of another organization', async () => {
    const { service, prisma } = await setup();
    prisma.ingredient.findMany.mockResolvedValue([
      { ...source, organizationId: testId('org', 2), userId: owner },
    ]);
    expect(
      await service.projectIngredients(threadScope, [ingredientId]),
    ).toEqual([]);
  });

  it("signs a participant's asset and withholds a stranger's in a brand thread", async () => {
    const { service, prisma } = await setup();
    prisma.asset.findMany.mockResolvedValue([
      {
        id: 'asset-1',
        category: 'IMAGE',
        cloudObjectKey: 'assets/images/one.png',
        parentBrandId: null,
        parentType: 'USER',
        userId: owner,
      },
      {
        id: 'asset-2',
        category: 'IMAGE',
        cloudObjectKey: 'assets/images/two.png',
        parentBrandId: null,
        parentType: 'USER',
        userId: stranger,
      },
    ] as never);
    const result = await service.projectAssets(
      { ...threadScope, brandId: testId('brand', 1) },
      ['asset-1', 'asset-2'],
    );
    expect(result[0].url).toContain('signed=1');
    expect(result[1].url).toBeNull();
  });
});

describe('AuthorizedMediaUrlService platform-admin projection', () => {
  const foreign: MediaDeliverySource = {
    ...source,
    id: testId('ingredient', 2),
    organizationId: testId('org', 2),
    s3Key: 'ingredients/images/foreign.png',
    scope: 'USER',
    userId: testId('user', 2),
  };

  it('grants previews for assets of other organizations next to the pinned organization', async () => {
    const { service, prisma } = await setup();
    prisma.ingredient.findMany
      .mockResolvedValueOnce([source])
      .mockResolvedValueOnce([foreign]);

    const projections = await service.projectIngredientsForPlatformAdmin(
      scope,
      [source.id, foreign.id],
    );

    expect(
      projections.map(({ grant, ingredientId }) => [
        ingredientId,
        grant.state,
        grant.url,
      ]),
    ).toEqual([
      [source.id, 'READY', expect.stringContaining('a%3Fb%23c%252F.png')],
      [foreign.id, 'READY', expect.stringContaining('foreign.png')],
    ]);
  });

  it('never grants an asset of another organization through the member projection', async () => {
    const { service, prisma } = await setup();
    prisma.ingredient.findMany.mockResolvedValue([foreign]);

    expect(await service.projectIngredients(scope, [foreign.id])).toEqual([]);
  });

  it('degrades one unsigned asset to FAILED without failing its neighbours', async () => {
    const { service, prisma } = await setup();
    prisma.ingredient.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        foreign,
        { ...foreign, id: 'broken', s3Key: '' },
      ]);

    const projections = await service.projectIngredientsForPlatformAdmin(
      scope,
      [foreign.id, 'broken'],
    );

    expect(
      projections.map(({ grant, ingredientId }) => [ingredientId, grant.state]),
    ).toEqual([
      [foreign.id, 'READY'],
      ['broken', 'FAILED'],
    ]);
  });
});

describe('AuthorizedMediaUrlService member projection of shared media', () => {
  const ownerOrganizationId = testId('org', 9);
  const recipientScope = {
    brandId: testId('brand', 2),
    organizationId,
    userId,
  };
  const sharedId = testId('ingredient', 7);
  const privateId = testId('ingredient', 8);
  const owned = (id: string, organization: string): MediaDeliverySource => ({
    ...source,
    id,
    organizationId: organization,
    s3Key: `ingredients/images/${id}.png`,
    scope: 'USER',
    userId: testId('user', 9),
  });
  const grantOfCharacter = (overrides: Record<string, unknown> = {}) => ({
    availabilityMode: 'ALL_BRANDS',
    availableBrandIds: [],
    ownerOrganizationId,
    persona: {
      avatarIngredientId: sharedId,
      organizationId: ownerOrganizationId,
      references: [],
    },
    ...overrides,
  });

  /** Rows of the two organizations, each served only to a read that names it. */
  async function setupSharing() {
    const harness = await setup();
    const tenantOfReads: Array<string | undefined> = [];
    harness.prisma.ingredient.findMany.mockImplementation((async (args: {
      where: { id: { in: string[] }; organizationId: string };
    }) => {
      tenantOfReads.push(getTenantContext()?.organizationId);
      return [
        owned(sharedId, ownerOrganizationId),
        owned(privateId, ownerOrganizationId),
      ].filter(
        (row) =>
          row.organizationId === args.where.organizationId &&
          args.where.id.in.includes(row.id),
      );
    }) as never);
    return { ...harness, tenantOfReads };
  }

  it('opens a reference image of a character granted to the brand, read as its owner', async () => {
    const { service, prisma, tenantOfReads } = await setupSharing();
    prisma.personaGrant.findMany.mockResolvedValue([
      grantOfCharacter(),
    ] as never);

    const projections = await service.projectIngredients(recipientScope, [
      sharedId,
    ]);

    expect(
      projections.map(({ grant, ingredientId }) => [
        ingredientId,
        grant.state,
        grant.url,
      ]),
    ).toEqual([
      [sharedId, 'READY', expect.stringContaining(`${sharedId}.png`)],
    ]);
    // The first read is the caller's own organization, which holds nothing
    // (no tenant context in this harness); the owner's row is read under the
    // owner's tenant.
    expect(tenantOfReads).toEqual([undefined, ownerOrganizationId]);
  });

  it('keeps another organization asset blocked when no character grant covers it', async () => {
    const { service, prisma } = await setupSharing();
    prisma.personaGrant.findMany.mockResolvedValue([]);

    expect(
      await service.projectIngredients(recipientScope, [sharedId, privateId]),
    ).toEqual([]);
  });

  it('shares only the references of the granted character, not its owner other media', async () => {
    const { service, prisma } = await setupSharing();
    prisma.personaGrant.findMany.mockResolvedValue([
      grantOfCharacter(),
    ] as never);

    const projections = await service.projectIngredients(recipientScope, [
      sharedId,
      privateId,
    ]);

    expect(projections.map(({ ingredientId }) => ingredientId)).toEqual([
      sharedId,
    ]);
  });

  it.each([
    [
      'outside the brands the grant is limited to',
      {
        availabilityMode: 'SELECTED_BRANDS',
        availableBrandIds: [testId('brand', 9)],
      },
      recipientScope,
    ],
    ['for a caller with no brand', {}, { organizationId, userId }],
    [
      'when the character moved to another organization',
      {
        persona: {
          avatarIngredientId: sharedId,
          organizationId: testId('org', 5),
        },
      },
      recipientScope,
    ],
  ])('keeps the asset blocked %s', async (_name, grant, callerScope) => {
    const { service, prisma } = await setupSharing();
    prisma.personaGrant.findMany.mockResolvedValue([
      grantOfCharacter(grant),
    ] as never);

    expect(await service.projectIngredients(callerScope, [sharedId])).toEqual(
      [],
    );
  });

  it('gives a shared file the retention sweep deleted no preview URL', async () => {
    const { service, prisma } = await setupSharing();
    prisma.personaGrant.findMany.mockResolvedValue([
      grantOfCharacter(),
    ] as never);
    const expired = {
      ...owned(sharedId, ownerOrganizationId),
      storageExpiredAt: new Date('2026-11-01'),
    };
    prisma.ingredient.findMany.mockImplementation((async (args: {
      where: { organizationId: string };
    }) =>
      args.where.organizationId === ownerOrganizationId
        ? [expired]
        : []) as never);

    const [projection] = await service.projectIngredients(recipientScope, [
      sharedId,
    ]);

    expect([projection.grant.state, projection.grant.url]).toEqual([
      'FAILED',
      null,
    ]);
  });

  it('queries public post links concurrently across organizations in readPublicSources', async () => {
    const { service, prisma } = await setup();
    const orgA = testId('org', 21);
    const orgB = testId('org', 22);
    const ingA = testId('ingredient', 21);
    const ingB = testId('ingredient', 22);
    prisma.ingredient.findMany.mockResolvedValue([
      { ...source, id: ingA, isPublic: false, organizationId: orgA },
      { ...source, id: ingB, isPublic: false, organizationId: orgB },
    ] as never);

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let secondStarted = false;

    prisma.post.findMany.mockImplementation((async (args: {
      where: { organizationId: string };
    }) => {
      if (args.where.organizationId === orgA) {
        await firstGate;
        return [{ ingredientLinks: [{ ingredientId: ingA }] }];
      }
      secondStarted = true;
      releaseFirst();
      return [{ ingredientLinks: [{ ingredientId: ingB }] }];
    }) as never);

    const sources = await service.readPublicSources([ingA, ingB]);

    expect(secondStarted).toBe(true);
    expect(sources.map((entry) => entry.id)).toEqual([ingA, ingB]);
  });
});

describe('AuthorizedMediaUrlService signing metadata cache', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reuses cached ingredient metadata within the 30s TTL while still enforcing per-user authorization on every read', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T12:00:00Z'));
    const { service, prisma } = await setup();
    const otherUser = testId('user', 99);

    const first = await service.projectIngredients(scope, [ingredientId]);
    expect(first).toHaveLength(1);
    expect(first[0].grant.state).toBe('READY');
    expect(prisma.ingredient.findMany).toHaveBeenCalledTimes(1);

    // Same tenant, second read hits cache (no extra DB query).
    const second = await service.projectIngredients(scope, [ingredientId]);
    expect(second).toHaveLength(1);
    expect(second[0].grant.state).toBe('READY');
    expect(prisma.ingredient.findMany).toHaveBeenCalledTimes(1);

    // Different user in the same org still gets denied for USER-scoped private media!
    const denied = await service.projectIngredients(
      { organizationId, userId: otherUser },
      [ingredientId],
    );
    expect(denied).toEqual([]);
    expect(prisma.ingredient.findMany).toHaveBeenCalledTimes(1);
  });

  it('isolates cached ingredient and asset metadata strictly by organizationId', async () => {
    const { service, prisma } = await setup();
    const otherOrg = testId('org', 42);
    prisma.ingredient.findMany.mockImplementation((async (args: {
      where: { organizationId: string };
    }) =>
      args.where.organizationId === organizationId ? [source] : []) as never);
    prisma.asset.findMany.mockImplementation((async (args: {
      where: { parentOrgId: string };
    }) =>
      args.where.parentOrgId === organizationId
        ? [
            {
              category: 'IMAGE',
              cloudObjectKey: 'assets/images/tenant-a.png',
              id: 'asset-shared-id',
              parentBrandId: null,
              parentType: 'USER',
              userId,
            },
          ]
        : []) as never);

    expect(
      await service.projectIngredients(scope, [ingredientId]),
    ).toHaveLength(1);
    expect(
      await service.projectIngredients({ organizationId: otherOrg, userId }, [
        ingredientId,
      ]),
    ).toEqual([]);

    const orgAAssets = await service.projectAssets(scope, ['asset-shared-id']);
    expect(orgAAssets[0].url).toContain('signed=1');
    const orgBAssets = await service.projectAssets(
      { organizationId: otherOrg, userId },
      ['asset-shared-id'],
    );
    expect(orgBAssets).toEqual([{ assetId: 'asset-shared-id', url: null }]);
  });

  it('expires cached metadata after 30s and supports explicit invalidation', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T12:00:00Z'));
    const { service, prisma } = await setup();
    prisma.asset.findMany.mockResolvedValue([
      {
        category: 'LOGO',
        cloudObjectKey: 'logos/brand-1.png',
        id: 'asset-1',
        parentBrandId: testId('brand', 1),
        parentType: 'BRAND',
        userId: null,
      },
    ] as never);

    await service.projectIngredients(scope, [ingredientId]);
    await service.projectAssets(scope, ['asset-1']);
    expect(prisma.ingredient.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.asset.findMany).toHaveBeenCalledTimes(1);

    // Explicit invalidation forces a fresh DB read immediately.
    service.invalidateIngredientMetadata(organizationId, ingredientId);
    service.invalidateAssetMetadata(organizationId, 'asset-1');
    await service.projectIngredients(scope, [ingredientId]);
    await service.projectAssets(scope, ['asset-1']);
    expect(prisma.ingredient.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.asset.findMany).toHaveBeenCalledTimes(2);

    // Advancing past the 30s TTL expires both caches and observes newly deleted rows.
    vi.advanceTimersByTime(30_001);
    prisma.ingredient.findMany.mockResolvedValue([]);
    prisma.asset.findMany.mockResolvedValue([]);
    expect(await service.projectIngredients(scope, [ingredientId])).toEqual([]);
    expect(await service.projectAssets(scope, ['asset-1'])).toEqual([
      { assetId: 'asset-1', url: null },
    ]);
    expect(prisma.ingredient.findMany).toHaveBeenCalledTimes(3);
    expect(prisma.asset.findMany).toHaveBeenCalledTimes(3);
  });

  it('never caches missing, deleted, expired, or key-less rows as ready', async () => {
    const { service, prisma } = await setup();
    const pendingId = testId('ingredient', 55);
    const expiredId = testId('ingredient', 56);

    // First read: pending row has no s3Key yet; expired row has storageExpiredAt.
    prisma.ingredient.findMany.mockResolvedValueOnce([
      { ...source, id: pendingId, s3Key: null },
      {
        ...source,
        id: expiredId,
        storageExpiredAt: new Date('2026-11-01T00:00:00Z'),
      },
    ]);
    const first = await service.projectIngredients(scope, [
      pendingId,
      expiredId,
    ]);
    expect(first.map((p) => p.grant.state)).toEqual(['FAILED', 'FAILED']);

    // Second read: pending row finishes generating with a valid key -> picked up immediately.
    prisma.ingredient.findMany.mockResolvedValueOnce([
      { ...source, id: pendingId, s3Key: 'ingredients/images/ready.png' },
      {
        ...source,
        id: expiredId,
        storageExpiredAt: new Date('2026-11-01T00:00:00Z'),
      },
    ]);
    const second = await service.projectIngredients(scope, [
      pendingId,
      expiredId,
    ]);
    expect(second.find((p) => p.ingredientId === pendingId)?.grant.state).toBe(
      'READY',
    );
    expect(second.find((p) => p.ingredientId === expiredId)?.grant.state).toBe(
      'FAILED',
    );
    expect(prisma.ingredient.findMany).toHaveBeenCalledTimes(2);
  });

  it('reports PENDING, not FAILED, for a PROCESSING ingredient whose key is not a stored object key yet', async () => {
    const { service, prisma, logger } = await setup();
    const id = testId('ingredient', 59);
    prisma.ingredient.findMany.mockImplementationOnce(
      async (
        query: NonNullable<
          Parameters<PrismaService['ingredient']['findMany']>[0]
        >,
      ) => {
        const selectedFields = new Set(Object.keys(query.select ?? {}));
        const row = {
          ...source,
          category: 'VIDEO',
          id,
          s3Key: 'https://provider.example/tmp/render.mp4',
          status: 'PROCESSING',
        };
        return [
          Object.fromEntries(
            Object.entries(row).filter(([field]) => selectedFields.has(field)),
          ),
        ];
      },
    );

    const [projection] = await service.projectIngredients(scope, [id]);

    expect(projection.grant).toEqual({
      expiresAt: null,
      id,
      purpose: 'preview',
      state: 'PENDING',
      url: null,
    });
    expect(
      logger.warn.mock.calls.filter(([, meta]) => meta?.id === id),
    ).toEqual([]);
  });

  it('reports PENDING (not FAILED) for PROCESSING or PENDING ingredients without a stored key yet, and transitions to READY once stored', async () => {
    const { service, prisma, logger } = await setup();
    const processingId = testId('ingredient', 57);
    const failedId = testId('ingredient', 58);

    prisma.ingredient.findMany.mockImplementationOnce(
      async (
        query: NonNullable<
          Parameters<PrismaService['ingredient']['findMany']>[0]
        >,
      ) => {
        const selectedFields = new Set(Object.keys(query.select ?? {}));
        const rows = [
          {
            ...source,
            category: 'VIDEO',
            id: processingId,
            s3Key: null,
            status: 'PROCESSING',
          },
          {
            ...source,
            category: 'VIDEO',
            id: failedId,
            s3Key: null,
            status: 'FAILED',
          },
        ];
        return rows.map((row) =>
          Object.fromEntries(
            Object.entries(row).filter(([field]) => selectedFields.has(field)),
          ),
        );
      },
    );
    const first = await service.projectIngredients(scope, [
      processingId,
      failedId,
    ]);
    expect(first.find((p) => p.ingredientId === processingId)?.grant).toEqual({
      expiresAt: null,
      id: processingId,
      purpose: 'preview',
      state: 'PENDING',
      url: null,
    });
    expect(first.find((p) => p.ingredientId === failedId)?.grant.state).toBe(
      'FAILED',
    );
    expect(
      logger.warn.mock.calls.filter(([, meta]) => meta?.id === processingId),
    ).toEqual([]);

    prisma.ingredient.findMany.mockResolvedValueOnce([
      {
        ...source,
        category: 'VIDEO',
        id: processingId,
        s3Key: 'ingredients/videos/ready.mp4',
        status: 'GENERATED',
      },
    ]);
    const second = await service.projectIngredients(scope, [processingId]);
    expect(second[0]?.grant.state).toBe('READY');
    expect(second[0]?.grant.url).toContain('ready.mp4');
  });

  it('still enforces brand gating on cached non-identity assets across different brands', async () => {
    const { service, prisma } = await setup();
    const brandA = testId('brand', 10);
    const brandB = testId('brand', 11);
    const owner = testId('user', 50);
    const viewer = testId('user', 51);
    prisma.asset.findMany.mockResolvedValue([
      {
        category: 'IMAGE',
        cloudObjectKey: 'references/ref-1.png',
        id: 'ref-1',
        parentBrandId: brandA,
        parentType: 'BRAND',
        userId: owner,
      },
    ] as never);

    const allowed = await service.projectAssets(
      { brandId: brandA, organizationId, userId: viewer },
      ['ref-1'],
    );
    expect(allowed[0].url).toContain('signed=1');

    // Cached hit for a viewer on Brand B must still be withheld.
    const withheld = await service.projectAssets(
      { brandId: brandB, organizationId, userId: viewer },
      ['ref-1'],
    );
    expect(withheld).toEqual([{ assetId: 'ref-1', url: null }]);
    expect(prisma.asset.findMany).toHaveBeenCalledTimes(1);
  });

  it('signs thumbnailKey alongside s3Key under the same tenant scope and fails open on malformed thumbnailKey', async () => {
    const { service, prisma, urls } = await setup();
    const validThumbId = testId('ingredient', 60);
    const malformedThumbId = testId('ingredient', 61);
    const foreignId = testId('ingredient', 62);
    prisma.ingredient.findMany.mockResolvedValueOnce([
      {
        ...source,
        id: validThumbId,
        s3Key: 'ingredients/images/full.png',
        thumbnailKey: 'ingredients/images/full-thumb.webp',
      },
      {
        ...source,
        id: malformedThumbId,
        s3Key: 'ingredients/images/full-2.png',
        thumbnailKey: 'https://evil.example/escape.webp',
      },
      {
        ...source,
        id: foreignId,
        organizationId: testId('org', 99),
        s3Key: 'ingredients/images/foreign.png',
        thumbnailKey: 'ingredients/images/foreign-thumb.webp',
      },
    ]);

    const projections = await service.projectIngredients(scope, [
      validThumbId,
      malformedThumbId,
      foreignId,
    ]);

    const valid = projections.find((p) => p.ingredientId === validThumbId);
    expect(valid?.grant.state).toBe('READY');
    expect(valid?.grant.url).toContain('full.png');
    expect(valid?.grant.thumbnailUrl).toContain('full-thumb.webp');
    expect(valid?.grant.thumbnailUrl).toContain('signed=1');

    const malformed = projections.find(
      (p) => p.ingredientId === malformedThumbId,
    );
    expect(malformed?.grant.state).toBe('READY');
    expect(malformed?.grant.url).toContain('full-2.png');
    expect(malformed?.grant.thumbnailUrl).toBeUndefined();

    expect(
      projections.find((p) => p.ingredientId === foreignId),
    ).toBeUndefined();
    expect(urls.buildUrl).not.toHaveBeenCalledWith(
      'ingredients/images/foreign-thumb.webp',
    );
  });
});
