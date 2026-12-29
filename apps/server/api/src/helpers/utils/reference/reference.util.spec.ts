import { AssetsService } from '@api/collections/assets/services/assets.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import {
  buildReferenceImageUrl,
  buildReferenceImageUrls,
} from '@api/helpers/utils/reference/reference.util';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import type { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { guardTenant } from '@api/shared/testing/guard-tenant';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { AssetCategory, IngredientCategory } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import {
  isCrossOrgUnsafe,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';
import type { ModuleRef } from '@nestjs/core';

vi.unmock('@genfeedai/prisma');

const CDN = 'https://cdn.example.test';

/** Media of two organizations, read through the tenant guard of the hosted product. */
function createWorld({ isAuthorized = false } = {}) {
  const tables = createInMemoryTables();
  const reads: string[] = [];
  /** The ids looked up outside the organization of the request. */
  const outside = new Set<unknown>();
  const outage: { error?: Error } = {};
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      onQuery: (statement, args) => {
        reads.push(statement);
        if (isCrossOrgUnsafe()) outside.add((args.where as Row).id);
        guardTenant(statement, args);
        if (outage.error) throw outage.error;
      },
    }) as object,
  );
  const warnings: unknown[] = [];
  const logger = createMockLogger({
    warn: (...line: unknown[]) => warnings.push(line),
  });
  const config = asConfigService({
    cdnUrl: CDN,
    ingredientsEndpoint: `${CDN}/ingredients`,
    isAuthorizedMediaDeliveryEnabled: isAuthorized,
    isCdnSigningEnabled: true,
    mediaUrlConfig: {
      cdnUrl: CDN,
      signing: { keyPairId: 'key-pair', privateKey: 'unused', ttlSeconds: 900 },
    },
  });
  const services = {
    assetsService: new AssetsService(prisma, logger),
    authorizedMediaUrls: new AuthorizedMediaUrlService(
      prisma,
      config,
      {
        buildUrl: (key: string) => `${CDN}/${key}?signed`,
      } as unknown as MediaUrlService,
      logger,
    ),
    configService: config,
    ingredientsService: new IngredientsService(
      prisma,
      logger,
      {} as unknown as ModuleRef,
    ),
    loggerService: logger,
    organizationId: 'org-1',
  };
  type Options = Partial<Parameters<typeof buildReferenceImageUrls>[0]>;

  return {
    addAsset: (id: string, category: AssetCategory, values: Row = {}) =>
      tables.insert('asset', {
        category,
        cloudObjectKey: `assets/${id}.png`,
        id,
        parentOrgId: 'org-1',
        ...values,
      }),
    addMedia: (id: string, values: Row = {}) =>
      tables.insert('ingredient', {
        category: IngredientCategory.IMAGE,
        id,
        organizationId: 'org-1',
        s3Key: `media/${id}.png`,
        ...values,
      }),
    outage,
    outside,
    reads,
    url: (referenceId: string, options: Options = {}) =>
      runWithTenantContext({ organizationId: 'org-1' }, () =>
        buildReferenceImageUrl({ ...services, ...options, referenceId }),
      ),
    urls: (referenceIds: string[], options: Options = {}) =>
      runWithTenantContext({ organizationId: 'org-1' }, () =>
        buildReferenceImageUrls({ ...services, ...options, referenceIds }),
      ),
    warnings,
  };
}

const notFound = (reference: string) => [
  'Reference not found or invalid',
  { reference },
];

describe('the address of a reference image', () => {
  it('is the image itself, or the still of a video', async () => {
    const world = createWorld();
    world.addMedia('photo');
    world.addMedia('clip', { category: IngredientCategory.VIDEO });

    await expect(world.url('photo')).resolves.toBe(
      `${CDN}/ingredients/images/photo`,
    );
    await expect(world.url('clip')).resolves.toBe(
      `${CDN}/ingredients/thumbnails/clip`,
    );
  });

  it.each([
    [AssetCategory.REFERENCE, 'references'],
    [AssetCategory.LOGO, 'logos'],
    [AssetCategory.BANNER, 'banners'],
  ])('is found among the brand files: %s', async (category, folder) => {
    const world = createWorld();
    world.addAsset('file', category);

    await expect(world.url('file')).resolves.toBe(`${CDN}/${folder}/file`);
    expect(world.warnings).toEqual([]);
  });

  it('is empty without an id, and nothing is looked up', async () => {
    const world = createWorld();

    await expect(world.url('')).resolves.toBeNull();
    expect(world.reads).toEqual([]);
    expect(world.warnings).toEqual([]);
  });

  it('is empty for a file that is no picture', async () => {
    const world = createWorld();
    world.addMedia('song', { category: IngredientCategory.MUSIC });
    world.addAsset('font', AssetCategory.FONT);

    await expect(world.urls(['song', 'font'])).resolves.toEqual([]);
  });

  it('does not tell a foreign or deleted id from one that never existed', async () => {
    const world = createWorld();
    world.addMedia('foreign', { organizationId: 'org-2' });
    world.addMedia('deleted', { isDeleted: true });
    world.addAsset('foreign-logo', AssetCategory.LOGO, {
      parentOrgId: 'org-2',
    });
    world.addAsset('deleted-logo', AssetCategory.LOGO, { isDeleted: true });
    const ids = [
      'foreign',
      'deleted',
      'foreign-logo',
      'deleted-logo',
      'missing',
    ];

    for (const id of ids) await expect(world.url(id)).resolves.toBeNull();

    expect(world.warnings).toEqual(ids.map(notFound));
  });

  it('is empty when the lookup fails', async () => {
    const world = createWorld();
    world.addMedia('photo');
    world.outage.error = new Error('Database is down');

    await expect(world.url('photo')).resolves.toBeNull();
    expect(world.warnings).toContainEqual([
      'Reference lookup failed',
      { reference: 'photo' },
    ]);
  });
});

describe('the addresses of several reference images', () => {
  it('keep their order and leave out what cannot be used', async () => {
    const world = createWorld();
    world.addMedia('photo');
    world.addMedia('foreign', { organizationId: 'org-2' });
    world.addAsset('logo', AssetCategory.LOGO);

    await expect(
      world.urls(['logo', 'foreign', 'missing', 'photo']),
    ).resolves.toEqual([
      `${CDN}/logos/logo`,
      `${CDN}/ingredients/images/photo`,
    ]);
    await expect(world.urls([])).resolves.toEqual([]);
  });

  it('look up the same image once', async () => {
    const world = createWorld();
    world.addMedia('photo');

    await expect(world.urls(['photo', 'photo'])).resolves.toEqual([
      `${CDN}/ingredients/images/photo`,
      `${CDN}/ingredients/images/photo`,
    ]);
    expect(world.reads).toEqual(['ingredient.findFirst']);
  });

  it('are looked up at the same time', async () => {
    const world = createWorld();
    world.addMedia('photo');
    world.addMedia('other');

    const urls = world.urls(['photo', 'other']);

    // Both began before either had an answer.
    expect(world.reads).toHaveLength(2);
    await expect(urls).resolves.toHaveLength(2);
  });
});

describe('the reference image of a character another organization shared', () => {
  const grantedOwners = new Map([['shared', 'org-2']]);

  it('opens that one image, and no other of its owner', async () => {
    const world = createWorld();
    world.addMedia('shared', { organizationId: 'org-2' });
    world.addMedia('private', { organizationId: 'org-2' });
    world.addMedia('own');

    await expect(
      world.urls(['shared', 'private', 'own'], { grantedOwners }),
    ).resolves.toEqual([
      `${CDN}/ingredients/images/shared`,
      `${CDN}/ingredients/images/own`,
    ]);
    expect(world.warnings).toEqual([notFound('private')]);
    expect([...world.outside]).toEqual(['shared']);
  });

  it('is gone when its owner deletes it, or no longer owns it', async () => {
    const world = createWorld();
    const image = world.addMedia('shared', {
      isDeleted: true,
      organizationId: 'org-2',
    });
    await expect(world.url('shared', { grantedOwners })).resolves.toBeNull();

    Object.assign(image, { isDeleted: false, organizationId: 'org-3' });
    await expect(world.url('shared', { grantedOwners })).resolves.toBeNull();
  });
});

describe('with signed media addresses', () => {
  beforeEach(() => {
    vi.stubEnv('GENFEED_CLOUD', 'true');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('signs the stored file, also of a shared character', async () => {
    const world = createWorld({ isAuthorized: true });
    world.addMedia('photo');
    world.addMedia('shared', { organizationId: 'org-2' });
    world.addAsset('logo', AssetCategory.LOGO);

    await expect(
      world.urls(['photo', 'shared', 'logo'], {
        grantedOwners: new Map([['shared', 'org-2']]),
      }),
    ).resolves.toEqual([
      `${CDN}/media/photo.png?signed`,
      `${CDN}/media/shared.png?signed`,
      `${CDN}/assets/logo.png?signed`,
    ]);
  });

  it('has none for a video, which would need an unsigned one', async () => {
    const world = createWorld({ isAuthorized: true });
    world.addMedia('clip', { category: IngredientCategory.VIDEO });

    await expect(world.url('clip')).resolves.toBeNull();
    expect(world.warnings).toEqual([
      ['Video reference has no authorized frame URL', { reference: 'clip' }],
    ]);
  });

  it('has none for a brand file without a stored key', async () => {
    const world = createWorld({ isAuthorized: true });
    world.addAsset('logo', AssetCategory.LOGO, { cloudObjectKey: null });

    await expect(world.url('logo')).resolves.toBeNull();
  });

  it('has none, rather than an unsigned one, when nothing can sign', async () => {
    const world = createWorld({ isAuthorized: true });
    world.addMedia('photo');
    world.addAsset('logo', AssetCategory.LOGO);

    await expect(
      world.urls(['photo', 'logo'], { authorizedMediaUrls: undefined }),
    ).resolves.toEqual([]);
    expect(world.warnings).toEqual([
      ['Reference lookup failed', { reference: 'photo' }],
      ['Reference lookup failed', { reference: 'logo' }],
    ]);
  });
});
