import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ASSET_ORIGIN_GENERATION_PENDING } from '@api/collections/assets/constants/asset-origin.constant';
import type { CreateAssetDto } from '@api/collections/assets/dto/create-asset.dto';
import type { CreateFromIngredientDto } from '@api/collections/assets/dto/create-from-ingredient.dto';
import { AssetIngestionService } from '@api/collections/assets/services/asset-ingestion.service';
import { AssetsService } from '@api/collections/assets/services/assets.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import type { CacheService } from '@api/services/cache/cache.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  AssetCategory,
  AssetParent,
  BrandKitSlot,
  FileInputType,
  IngredientCategory,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { ModuleRef } from '@nestjs/core';

vi.unmock('@genfeedai/prisma');

const { storage } = vi.hoisted(() => ({
  storage: {
    isDown: false,
    objects: [] as { body: string; contentType?: string; key: string }[],
  },
}));
vi.mock('@genfeedai/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/storage')>()),
  createStorageProvider: () => ({
    upload: async (body: Buffer, key: string, contentType?: string) => {
      if (storage.isDown) throw new Error('storage down');
      storage.objects.push({ body: body.toString('utf8'), contentType, key });
      return key;
    },
  }),
}));

const ORG = testId('organization');
const OTHER_ORG = testId('organization', 2);
const BRAND = testId('brand');
const OTHER_BRAND = testId('brand', 2);
const USER_ID = testId('user');
const INGREDIENT = testId('ingredient');
const METADATA = testId('metadata');

const user = {
  id: 'legacy-user-id',
  organizationId: ORG,
  userId: USER_ID,
} as User;

const file = {
  buffer: Buffer.from('file'),
  mimetype: 'image/png',
  originalname: 'logo.png',
  size: 1024,
} as Express.Multer.File;

const SVG = 'http://www.w3.org/2000/svg';
const svgFile = {
  buffer: Buffer.from(
    `<svg xmlns="${SVG}" width="80" height="20"><script>alert(1)</script><rect width="80" height="20"/></svg>`,
  ),
  mimetype: 'image/svg+xml',
  originalname: 'mark.svg',
  size: 128,
} as Express.Multer.File;
const SANITIZED_SVG = `<svg xmlns="${SVG}" xmlns:xlink="http://www.w3.org/1999/xlink" width="80" height="20"><rect width="80" height="20"></rect></svg>`;

const logoUpload: CreateAssetDto = {
  category: AssetCategory.LOGO,
  parentId: BRAND,
  parentType: AssetParent.BRAND,
};

const fromIngredient: CreateFromIngredientDto = {
  category: AssetCategory.LOGO,
  ingredientId: INGREDIENT,
  parentId: BRAND,
};

/**
 * The real ingestion, asset, ingredient and metadata services on in-memory
 * tables. The files service, object storage, cache and sockets are stand-ins.
 */
function createWorld() {
  storage.isDown = false;
  storage.objects.length = 0;
  const tables = createInMemoryTables();
  const prisma = asPrismaService(createInMemoryPrisma(tables) as object);
  const logger = createMockLogger();
  const assets = () => tables.table('asset');
  /** What a brand or organization read can pick: live and not pending. */
  const visible = () =>
    assets()
      .filter(
        (row) =>
          !row.isDeleted && row.origin !== ASSET_ORIGIN_GENERATION_PENDING,
      )
      .map((row) => row.id);

  const files = {
    copies: [] as unknown[][],
    uploads: [] as Row[],
    /** Runs while the file is being stored; throw to make storing fail. */
    onStore: (): void => undefined,
  };
  const cache = {
    deleted: [] as string[],
    /** Each cleared tag list, with what a read would have re-cached. */
    invalidations: [] as { tags: string[]; visible: unknown[] }[],
  };
  const events = {
    assets: [] as unknown[][],
    brands: [] as unknown[][],
  };

  tables.insert('brand', { id: BRAND, organizationId: ORG });
  tables.insert('brand', { id: OTHER_BRAND, organizationId: OTHER_ORG });

  const service = new AssetIngestionService(
    new AssetsService(prisma, logger),
    {
      del: async (key: string) => {
        cache.deleted.push(key);
      },
      invalidateByTags: async (tags: string[]) => {
        cache.invalidations.push({ tags, visible: visible() });
      },
    } as unknown as CacheService,
    {
      copyInS3: async (...copy: unknown[]) => {
        files.onStore();
        files.copies.push(copy);
      },
      // The files service reads the size of an SVG and refuses other fixtures.
      processImage: async (input: Buffer) => {
        if (!input.toString().startsWith('<svg')) {
          throw Object.assign(new Error('unreadable'), {
            response: { status: 422 },
          });
        }
        return {
          decoder: 'test',
          metadata: { format: 'svg', height: 20, width: 80 },
          outputs: [],
        };
      },
      uploadToS3: async (
        key: string,
        folder: string,
        source: { contentType: string; data: Buffer; type: string },
      ) => {
        files.onStore();
        files.uploads.push({
          ...source,
          data: source.data.toString('utf8'),
          folder,
          key,
        });
      },
    } as unknown as FilesClientService,
    new IngredientsService(prisma, logger, {} as unknown as ModuleRef),
    logger,
    new MetadataService(prisma, logger),
    {
      publishAssetStatus: async (...event: unknown[]) => {
        events.assets.push(event);
      },
      publishBrandRefresh: async (...event: unknown[]) => {
        events.brands.push(event);
      },
    } as unknown as NotificationsPublisherService,
    prisma,
  );

  return {
    /** A live asset that was there before. */
    addAsset: (values: Row = {}) =>
      tables.insert('asset', {
        category: AssetCategory.LOGO,
        parentBrandId: BRAND,
        parentOrgId: ORG,
        parentType: AssetParent.BRAND,
        ...values,
      }),
    addIngredient: (values: Row = {}) => {
      tables.insert('metadata', { id: METADATA });
      return tables.insert('ingredient', {
        category: IngredientCategory.IMAGE,
        id: INGREDIENT,
        metadataId: METADATA,
        organizationId: ORG,
        userId: USER_ID,
        ...values,
      });
    },
    assets,
    cache,
    events,
    files,
    service,
    tables,
    /** The row the call added, after the ones seeded before it. */
    added: (): Row => assets()[assets().length - 1],
    visible,
  };
}

describe('AssetIngestionService', () => {
  it('stores a brand logo, then retires only the logo it replaces', async () => {
    const world = createWorld();
    const primary = world.addAsset({ kitSlot: BrandKitSlot.LOGO_PRIMARY });
    const unslotted = world.addAsset({ kitSlot: null });
    const icon = world.addAsset({ kitSlot: BrandKitSlot.LOGO_ICON });
    const banner = world.addAsset({ category: AssetCategory.BANNER });
    const elsewhere = world.addAsset({ parentBrandId: OTHER_BRAND });

    const created = await world.service.createUpload(user, file, logoUpload);

    const row = world.added();
    expect(created.id).toBe(row.id);
    expect(row).toMatchObject({
      category: AssetCategory.LOGO,
      isDeleted: false,
      kitSlot: BrandKitSlot.LOGO_PRIMARY,
      origin: null,
      parentBrandId: BRAND,
      parentOrgId: ORG,
      userId: USER_ID,
    });
    expect(world.files.uploads).toEqual([
      {
        contentType: 'image/png',
        data: 'file',
        folder: 'logos',
        key: row.id,
        type: FileInputType.BUFFER,
      },
    ]);
    expect(primary.isDeleted).toBe(true);
    expect(unslotted.isDeleted).toBe(true);
    expect([icon, banner, elsewhere].map((kept) => kept.isDeleted)).toEqual([
      false,
      false,
      false,
    ]);
  });

  it('retires only the same slot when a logo variant is uploaded', async () => {
    const world = createWorld();
    const primary = world.addAsset({ kitSlot: BrandKitSlot.LOGO_PRIMARY });
    const unslotted = world.addAsset({ kitSlot: null });
    const icon = world.addAsset({ kitSlot: BrandKitSlot.LOGO_ICON });

    await world.service.createUpload(user, file, {
      ...logoUpload,
      kitSlot: BrandKitSlot.LOGO_ICON,
    });

    expect(icon.isDeleted).toBe(true);
    expect([primary.isDeleted, unslotted.isDeleted]).toEqual([false, false]);
  });

  it('clears the brand caches only once the new logo can be read, and tells the uploader', async () => {
    const world = createWorld();
    world.addAsset();

    const created = await world.service.createUpload(user, file, logoUpload);

    expect(world.cache.invalidations).toEqual([
      { tags: ['brands', 'links', 'assets', 'public'], visible: [created.id] },
    ]);
    expect(world.cache.deleted).toEqual([`brand:${BRAND}`]);
    expect(world.events.assets).toEqual([
      [
        created.id,
        'completed',
        USER_ID,
        {
          assetId: created.id,
          category: AssetCategory.LOGO,
          parentId: BRAND,
          parentType: AssetParent.BRAND,
        },
      ],
    ]);
    expect(world.events.brands).toEqual([
      [BRAND, USER_ID, { assetId: created.id, category: AssetCategory.LOGO }],
    ]);
  });

  it('keeps the previous image readable while an upload is stored', async () => {
    const world = createWorld();
    const previous = world.addAsset();
    let readableMeanwhile: unknown[] = [];
    world.files.onStore = () => {
      readableMeanwhile = world.visible();
    };

    await world.service.createUpload(user, file, logoUpload);

    expect(readableMeanwhile).toEqual([previous.id]);
    expect(world.visible()).toEqual([world.added().id]);
  });

  it('keeps the previous image and drops the new row when the upload fails', async () => {
    const world = createWorld();
    const previous = world.addAsset();
    world.files.onStore = () => {
      throw new Error('s3 down');
    };

    await expect(
      world.service.createUpload(user, file, logoUpload),
    ).rejects.toThrow('s3 down');

    expect(world.visible()).toEqual([previous.id]);
    expect(world.added().isDeleted).toBe(true);
    expect(world.events.assets).toEqual([]);
    expect(world.cache.invalidations).toEqual([]);
  });

  it('stores an SVG logo sanitized, with the vector kept as an opaque download', async () => {
    const world = createWorld();

    await world.service.createUpload(user, svgFile, logoUpload);

    const row = world.added();
    expect(world.files.uploads).toEqual([
      {
        contentType: 'image/svg+xml',
        data: SANITIZED_SVG,
        folder: 'logos',
        key: row.id,
        type: FileInputType.BUFFER,
      },
    ]);
    expect(storage.objects).toEqual([
      {
        body: SANITIZED_SVG,
        contentType: 'application/octet-stream',
        key: expect.stringMatching(
          new RegExp(
            `^brand-vectors/${ORG}/${BRAND}/${row.id}/[0-9a-f-]+\\.svg$`,
          ),
        ),
      },
    ]);
    expect(row).toMatchObject({
      originalFormat: 'svg',
      originalHeight: 20,
      originalWidth: 80,
      vectorObjectKey: storage.objects[0].key,
    });
  });

  it('keeps the previous logo when the SVG original cannot be stored', async () => {
    const world = createWorld();
    const previous = world.addAsset();
    storage.isDown = true;

    await expect(
      world.service.createUpload(user, svgFile, logoUpload),
    ).rejects.toMatchObject({ message: 'svg_logo_unstorable', status: 503 });

    expect(world.visible()).toEqual([previous.id]);
    expect(world.added().isDeleted).toBe(true);
  });

  it('refuses an SVG banner before creating anything', async () => {
    const world = createWorld();

    await expect(
      world.service.createUpload(user, svgFile, {
        ...logoUpload,
        category: AssetCategory.BANNER,
      }),
    ).rejects.toMatchObject({ status: 400 });

    expect(world.assets()).toEqual([]);
    expect(storage.objects).toEqual([]);
  });

  it('refuses a font on both routes without writing or storing anything', async () => {
    const world = createWorld();
    world.addIngredient();

    await expect(
      world.service.createUpload(user, file, {
        ...logoUpload,
        category: AssetCategory.FONT,
      }),
    ).rejects.toThrow('font_asset_dedicated_route_required');
    await expect(
      world.service.createFromIngredient(user, {
        ...fromIngredient,
        category: AssetCategory.FONT,
      }),
    ).rejects.toThrow('font_asset_dedicated_route_required');

    expect(world.assets()).toEqual([]);
    expect(world.files).toMatchObject({ copies: [], uploads: [] });
    expect(world.cache.invalidations).toEqual([]);
    expect(world.events.brands).toEqual([]);
  });

  it('answers 404 and writes nothing for a brand of another organization', async () => {
    const world = createWorld();
    const theirs = world.addAsset({
      parentBrandId: OTHER_BRAND,
      parentOrgId: OTHER_ORG,
    });

    await expect(
      world.service.createUpload(user, file, {
        ...logoUpload,
        parentId: OTHER_BRAND,
      }),
    ).rejects.toMatchObject({ status: 404 });

    expect(world.assets()).toEqual([theirs]);
    expect(theirs.isDeleted).toBe(false);
    expect(world.files.uploads).toEqual([]);
  });

  it('refuses a logo for an organization other than the session one', async () => {
    const world = createWorld();

    await expect(
      world.service.createUpload(user, file, {
        category: AssetCategory.LOGO,
        parentId: OTHER_ORG,
        parentType: AssetParent.ORGANIZATION,
      }),
    ).rejects.toMatchObject({ status: 403 });

    expect(world.assets()).toEqual([]);
  });

  it('replaces the organization logo of the session organization only', async () => {
    const world = createWorld();
    const organizationLogo = {
      parentBrandId: null,
      parentType: AssetParent.ORGANIZATION,
    };
    const previous = world.addAsset(organizationLogo);
    const theirs = world.addAsset({
      ...organizationLogo,
      parentOrgId: OTHER_ORG,
    });
    const brandLogo = world.addAsset();

    await world.service.createUpload(user, file, {
      category: AssetCategory.LOGO,
      parentId: ORG,
      parentType: AssetParent.ORGANIZATION,
    });

    expect(previous.isDeleted).toBe(true);
    expect(world.added().isDeleted).toBe(false);
    expect([theirs.isDeleted, brandLogo.isDeleted]).toEqual([false, false]);
    expect(world.added()).toMatchObject({
      parentOrgId: ORG,
      parentType: AssetParent.ORGANIZATION,
    });
    expect(world.cache.invalidations.map(({ tags }) => tags)).toEqual([
      ['organizations'],
    ]);
    expect(world.events.brands).toEqual([]);
  });

  it('keeps the organization logo when the upload of a new one fails', async () => {
    const world = createWorld();
    const previous = world.addAsset({
      parentBrandId: null,
      parentType: AssetParent.ORGANIZATION,
    });
    world.files.onStore = () => {
      throw new Error('s3 down');
    };

    await expect(
      world.service.createUpload(user, file, {
        category: AssetCategory.LOGO,
        parentId: ORG,
        parentType: AssetParent.ORGANIZATION,
      }),
    ).rejects.toThrow('s3 down');

    expect(previous.isDeleted).toBe(false);
    expect(world.added().isDeleted).toBe(true);
  });

  it('stores an upload without a parent when the parent id is not an id', async () => {
    const world = createWorld();
    const previous = world.addAsset();

    await world.service.createUpload(user, file, {
      category: AssetCategory.REFERENCE,
      parentId: 'invalid-id',
      parentType: AssetParent.BRAND,
    });

    expect(world.added().parentBrandId).toBeUndefined();
    expect(world.added().parentOrgId).toBeUndefined();
    expect(previous.isDeleted).toBe(false);
    expect(world.events.brands).toEqual([]);
  });

  it('reports to the account id when the session carries no user id', async () => {
    const world = createWorld();

    await world.service.createUpload(
      { ...user, userId: undefined } as unknown as User,
      file,
      logoUpload,
    );

    expect(world.events.assets[0][2]).toBe(user.id);
  });

  it('publishes nothing when there is nobody to tell', async () => {
    const world = createWorld();
    world.addIngredient({ userId: undefined });
    const nobody = { organizationId: ORG } as User;

    await world.service.createUpload(nobody, file, logoUpload);
    await world.service.createFromIngredient(nobody, fromIngredient);

    expect(world.events).toEqual({ assets: [], brands: [] });
  });

  it('copies an owned image to the brand slot and announces it', async () => {
    const world = createWorld();
    world.addIngredient();
    const previous = world.addAsset();
    const icon = world.addAsset({ kitSlot: BrandKitSlot.LOGO_ICON });
    let readableMeanwhile: unknown[] = [];
    world.files.onStore = () => {
      readableMeanwhile = world.visible();
    };

    const created = await world.service.createFromIngredient(
      user,
      fromIngredient,
    );

    expect(readableMeanwhile).toEqual([previous.id, icon.id]);
    expect(world.files.copies).toEqual([
      [INGREDIENT, created.id, 'images', 'logos'],
    ]);
    expect(world.added()).toMatchObject({
      kitSlot: BrandKitSlot.LOGO_PRIMARY,
      origin: null,
      parentBrandId: BRAND,
      parentOrgId: ORG,
      userId: USER_ID,
    });
    expect(world.visible()).toEqual([icon.id, created.id]);
    expect(world.cache.invalidations[0].visible).toEqual([icon.id, created.id]);
    expect(world.cache.deleted).toEqual([`brand:${BRAND}`]);
    expect(world.events.assets).toEqual([
      [
        created.id,
        'completed',
        USER_ID,
        {
          assetId: created.id,
          category: AssetCategory.LOGO,
          parentId: BRAND,
          parentType: AssetParent.BRAND,
        },
      ],
    ]);
    expect(world.events.brands).toEqual([
      [BRAND, USER_ID, { assetId: created.id, category: AssetCategory.LOGO }],
    ]);
  });

  it('copies from the key the image is stored under, not one built from its id', async () => {
    const world = createWorld();
    // With authorized media delivery on, an image is stored under a fresh key.
    world.addIngredient({
      s3Key: 'ingredients/images/6f1c2d3e-0000-4000-8000-000000000000.jpg',
    });

    const created = await world.service.createFromIngredient(user, {
      ...fromIngredient,
      category: AssetCategory.BANNER,
    });

    expect(world.files.copies).toEqual([
      [
        '6f1c2d3e-0000-4000-8000-000000000000.jpg',
        created.id,
        'images',
        'banners',
      ],
    ]);
  });

  it('falls back to the id key when the recorded key is a URL', async () => {
    const world = createWorld();
    world.addIngredient({
      s3Key: 'https://cdn.genfeed.ai/ingredients/images/x.jpg',
    });

    const created = await world.service.createFromIngredient(
      user,
      fromIngredient,
    );

    expect(world.files.copies).toEqual([
      [INGREDIENT, created.id, 'images', 'logos'],
    ]);
  });

  it.each([
    ['of another organization', { organizationId: OTHER_ORG }],
    ['of another member', { userId: testId('user', 2) }],
    ['that was deleted', { isDeleted: true }],
  ])('answers 404 for an image %s', async (_name, values) => {
    const world = createWorld();
    world.addIngredient(values);

    await expect(
      world.service.createFromIngredient(user, fromIngredient),
    ).rejects.toMatchObject({ status: 404 });

    expect(world.assets()).toEqual([]);
    expect(world.files.copies).toEqual([]);
  });

  it('refuses a brand of another organization as the destination', async () => {
    const world = createWorld();
    world.addIngredient();

    await expect(
      world.service.createFromIngredient(user, {
        ...fromIngredient,
        parentId: OTHER_BRAND,
      }),
    ).rejects.toMatchObject({ status: 404 });

    expect(world.assets()).toEqual([]);
    expect(world.files.copies).toEqual([]);
  });

  it('only copies to a logo or a banner', async () => {
    const world = createWorld();
    world.addIngredient();

    await expect(
      world.service.createFromIngredient(user, {
        ...fromIngredient,
        category: AssetCategory.REFERENCE,
      }),
    ).rejects.toMatchObject({
      response: { detail: 'Category must be logo or banner' },
    });

    expect(world.assets()).toEqual([]);
  });

  it.each([
    [
      'something other than an image',
      { category: IngredientCategory.VIDEO },
      'Only images can be set as logo or banner',
    ],
    [
      'an image without a metadata id',
      { metadataId: null },
      'Ingredient metadata not found',
    ],
    [
      'an image whose metadata is gone',
      { metadataId: testId('metadata', 2) },
      'Ingredient metadata not found',
    ],
  ])('refuses %s', async (_name, values, detail) => {
    const world = createWorld();
    world.addIngredient(values);

    await expect(
      world.service.createFromIngredient(user, fromIngredient),
    ).rejects.toMatchObject({ response: { detail } });

    expect(world.assets()).toEqual([]);
    expect(world.files.copies).toEqual([]);
  });

  it('keeps the previous image and drops the new row when the copy fails', async () => {
    const world = createWorld();
    world.addIngredient();
    const previous = world.addAsset();
    world.files.onStore = () => {
      throw new Error('S3 failure');
    };

    await expect(
      world.service.createFromIngredient(user, fromIngredient),
    ).rejects.toMatchObject({
      response: {
        detail:
          'Failed to copy ingredient file. The source file may not exist or there was an S3 error.',
      },
    });

    expect(world.visible()).toEqual([previous.id]);
    expect(world.added().isDeleted).toBe(true);
    expect(world.cache.invalidations).toEqual([]);
    expect(world.events.assets).toEqual([]);
  });
});
