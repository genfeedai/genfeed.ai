import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { IngredientsOperationsController } from '@api/collections/ingredients/controllers/ingredients-operations.controller';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { UPLOADED_STORAGE_QUOTA_BYTES } from '@api/collections/ingredients/utils/uploaded-storage-quota.util';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { CacheService } from '@api/services/cache/cache.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  AssetScope,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MemberRole,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { ModuleRef } from '@nestjs/core';
import type { Request } from 'express';

vi.unmock('@genfeedai/prisma');

const ORG = testId('org');
const OTHER_ORG = testId('org', 2);
const BRAND = testId('brand');
const USER_ID = testId('user');
const OTHER_USER = testId('user', 2);
const SOURCE = testId('ingredient');
const ENDPOINT = 'https://api.example.com/ingredients';

const user = {
  brandId: BRAND,
  id: 'account-1',
  organizationId: ORG,
  userId: USER_ID,
} as unknown as User;

const request = {
  originalUrl: '/api/ingredients',
  params: {},
  query: {},
} as unknown as Request;

const FILE_FACTS = {
  duration: 4,
  hasAudio: false,
  height: 1080,
  size: 2048,
  width: 1920,
};

/**
 * The routes on the real ingredient, metadata and media document services, on
 * in-memory tables. The files service, cache and sockets are stand-ins.
 */
function createRoutes({ isAuthorizedMediaDeliveryEnabled = false } = {}) {
  const tables = createInMemoryTables({
    relations: {
      ingredient: {
        metadata: { from: 'metadataId', table: 'metadata', to: 'id' },
      },
      member: { role: { from: 'roleId', table: 'role', to: 'id' } },
    },
  });
  const uploads = { bytes: 0 };
  // The hosted upload ceiling is read with SQL, which the fake cannot run.
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      methods: { $queryRaw: async () => [{ bytes: uploads.bytes }] },
    }) as object,
  );
  const logger = createMockLogger();

  const files = {
    /** Every source the files service was told to read. */
    read: [] as string[],
    uploads: [] as unknown[][],
    facts: { ...FILE_FACTS } as Row,
    /** Runs on each call; throw to make the files service refuse. */
    onCall: (): void => undefined,
  };
  const cache = {
    invalidated: [] as string[][],
    isDown: false,
  };
  const statuses: unknown[][] = [];

  const providers = new Map<unknown, unknown>();
  const moduleRef = {
    get: (token: unknown) => {
      const provider = providers.get(token);
      if (!provider) throw new Error('not provided');
      return provider;
    },
  } as unknown as ModuleRef;
  const ingredients = new IngredientsService(prisma, logger, moduleRef);
  const metadata = new MetadataService(prisma, logger);
  providers.set(IngredientsService, ingredients);
  providers.set(MetadataService, metadata);
  providers.set(SharedService, new SharedService(moduleRef));
  providers.set(CacheService, {
    invalidateByTags: async (tags: string[]) => {
      if (cache.isDown) throw new Error('redis down');
      cache.invalidated.push(tags);
    },
  });
  providers.set(FilesClientService, {
    extractMetadataFromUrl: async (url: string) => {
      files.onCall();
      files.read.push(url);
      return files.facts;
    },
    getPresignedDownloadUrlForObjectKey: async (key: string) =>
      `https://storage.test/${key}?signature=grant`,
    uploadToS3: async (...upload: unknown[]) => {
      files.onCall();
      files.uploads.push(upload);
      return files.facts;
    },
  });
  providers.set(NotificationsPublisherService, {
    publishIngredientStatus: async (...status: unknown[]) => {
      statuses.push(status);
    },
  });

  const controller = new IngredientsOperationsController(
    asConfigService({
      ingredientsEndpoint: ENDPOINT,
      isAuthorizedMediaDeliveryEnabled,
    }),
    ingredients,
    metadata,
    moduleRef,
    logger,
  );

  return {
    cache,
    controller,
    files,
    /** An image of the caller, with its metadata. */
    add: (values: Row = {}, facts: Row = {}): Row => {
      const described = tables.insert('metadata', {
        extension: 'jpg',
        height: 720,
        width: 1280,
        ...facts,
      });
      return tables.insert('ingredient', {
        brandId: BRAND,
        category: IngredientCategory.IMAGE,
        metadataId: described.id,
        organizationId: ORG,
        scope: AssetScope.USER,
        status: IngredientStatus.GENERATED,
        userId: USER_ID,
        ...values,
      });
    },
    /** Makes the caller an active member of the organization with this role. */
    join: (key: MemberRole): Row =>
      tables.insert('member', {
        isActive: true,
        organizationId: ORG,
        roleId: tables.insert('role', { key }).id,
        userId: USER_ID,
      }),
    metadataOf: (row: Row): Row =>
      tables.table('metadata').find(({ id }) => id === row.metadataId) ?? {},
    /** The row a clone added. */
    clone: (): Row => tables.table('ingredient')[1],
    ingredients: () => tables.table('ingredient'),
    statuses,
    uploads,
  };
}

type Routes = ReturnType<typeof createRoutes>;

const cloned = async (routes: Routes, id: string) => {
  const response = await routes.controller.cloneIngredient(request, user, id);
  // The file is copied after the answer has gone out.
  await vi.waitFor(() => expect(routes.statuses).toHaveLength(1));
  return response;
};

describe('IngredientsOperationsController', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('cloning', () => {
    it('adds the clone for the caller and finishes it once the file is copied', async () => {
      const routes = createRoutes();
      routes.add({ id: SOURCE, userId: OTHER_USER });

      const response = await cloned(routes, SOURCE);

      const clone = routes.clone();
      expect(response.data).toMatchObject({ id: clone.id });
      expect(clone).toMatchObject({
        brandId: BRAND,
        category: IngredientCategory.IMAGE,
        organizationId: ORG,
        parentId: SOURCE,
        status: IngredientStatus.GENERATED,
        userId: USER_ID,
      });
      expect(routes.files.uploads).toEqual([
        [
          clone.id,
          'images',
          { type: 'url', url: `${ENDPOINT}/images/${SOURCE}` },
        ],
      ]);
      expect(routes.metadataOf(clone)).toMatchObject(FILE_FACTS);
      expect(routes.statuses).toEqual([
        [
          clone.id,
          IngredientStatus.GENERATED,
          USER_ID,
          {
            category: IngredientCategory.IMAGE,
            message: 'Ingredient cloned successfully',
          },
        ],
      ]);
      expect(routes.cache.invalidated).toContainEqual(['ingredients']);
    });

    it.each([
      IngredientOrigin.UPLOADED,
      IngredientOrigin.GENERATED,
      IngredientOrigin.IMPORTED,
      IngredientOrigin.UNKNOWN,
    ])('keeps the %s origin on the clone', async (origin) => {
      const routes = createRoutes();
      routes.add({ id: SOURCE, origin });

      await cloned(routes, SOURCE);

      expect(routes.clone().origin).toBe(origin);
    });

    it('refuses to clone an upload once the hosted organization is at its storage ceiling', async () => {
      vi.stubEnv('GENFEED_CLOUD', 'true');
      const routes = createRoutes();
      routes.add({ id: SOURCE, origin: IngredientOrigin.UPLOADED });
      routes.uploads.bytes = UPLOADED_STORAGE_QUOTA_BYTES;

      await expect(
        routes.controller.cloneIngredient(request, user, SOURCE),
      ).rejects.toMatchObject({ status: 413 });

      expect(routes.ingredients()).toHaveLength(1);
      expect(routes.files.uploads).toEqual([]);
    });

    it('copies a video from and to the lower-case videos folder', async () => {
      const routes = createRoutes();
      routes.add({ category: IngredientCategory.VIDEO, id: SOURCE });

      await cloned(routes, SOURCE);

      expect(routes.files.uploads).toEqual([
        [
          routes.clone().id,
          'videos',
          { type: 'url', url: `${ENDPOINT}/videos/${SOURCE}` },
        ],
      ]);
    });

    it('reads the original through its stored key and keeps the new key with authorized delivery', async () => {
      const routes = createRoutes({ isAuthorizedMediaDeliveryEnabled: true });
      routes.add({ id: SOURCE, s3Key: 'ingredients/images/random-original' });
      routes.files.facts = {
        ...FILE_FACTS,
        s3Key: 'ingredients/images/random-clone',
        thumbnailKey: 'ingredients/thumbnails/random-clone',
      };

      await cloned(routes, SOURCE);

      expect(routes.files.uploads[0][2]).toEqual({
        type: 'url',
        url: 'https://storage.test/ingredients/images/random-original?signature=grant',
      });
      expect(routes.clone()).toMatchObject({
        s3Key: 'ingredients/images/random-clone',
        status: IngredientStatus.GENERATED,
        thumbnailKey: 'ingredients/thumbnails/random-clone',
      });
    });

    it('fails the clone of an original without a stored key, fetching nothing', async () => {
      const routes = createRoutes({ isAuthorizedMediaDeliveryEnabled: true });
      routes.add({ id: SOURCE });

      await cloned(routes, SOURCE);

      expect(routes.clone().status).toBe(IngredientStatus.FAILED);
      expect(routes.files.uploads).toEqual([]);
    });

    it('marks the clone failed and says why when the copy fails', async () => {
      const routes = createRoutes();
      routes.add({ id: SOURCE });
      routes.files.onCall = () => {
        throw new Error('s3 down');
      };

      await cloned(routes, SOURCE);

      expect(routes.clone().status).toBe(IngredientStatus.FAILED);
      expect(routes.statuses).toEqual([
        [
          routes.clone().id,
          IngredientStatus.FAILED,
          USER_ID,
          { category: IngredientCategory.IMAGE, error: 's3 down' },
        ],
      ]);
    });

    it('answers 404 for an asset of another organization and copies nothing', async () => {
      const routes = createRoutes();
      routes.add({ id: SOURCE, organizationId: OTHER_ORG });

      await expect(
        routes.controller.cloneIngredient(request, user, SOURCE),
      ).rejects.toMatchObject({ status: 404 });

      expect(routes.ingredients()).toHaveLength(1);
      expect(routes.files.uploads).toEqual([]);
    });
  });

  describe('reading the file facts again', () => {
    const refresh = (routes: Routes) =>
      routes.controller.refreshMetadata(request, SOURCE, user);

    it('stores what the file says and answers with the asset', async () => {
      const routes = createRoutes();
      const asset = routes.add({
        category: IngredientCategory.VIDEO,
        id: SOURCE,
      });

      const response = await refresh(routes);

      expect(routes.files.read).toEqual([`${ENDPOINT}/videos/${SOURCE}`]);
      expect(routes.files.uploads).toEqual([]);
      expect(routes.metadataOf(asset)).toMatchObject(FILE_FACTS);
      expect(response.data).toMatchObject({ id: SOURCE });
      expect(routes.cache.invalidated).toEqual([['ingredients']]);
    });

    it('keeps the known dimensions when the file gives none', async () => {
      const routes = createRoutes();
      const asset = routes.add({ id: SOURCE });
      routes.files.facts = { ...FILE_FACTS, height: 0, width: 0 };

      await refresh(routes);

      expect(routes.metadataOf(asset)).toMatchObject({
        height: 720,
        size: 2048,
        width: 1280,
      });
    });

    it('answers 500 with the reason when the file cannot be read', async () => {
      const routes = createRoutes();
      routes.add({ id: SOURCE });
      routes.files.onCall = () => {
        throw new Error('file is gone');
      };

      await expect(refresh(routes)).rejects.toMatchObject({
        response: {
          detail: 'file is gone',
          title: 'Failed to refresh metadata',
        },
        status: 500,
      });
    });

    it.each([
      ['of another organization', { organizationId: OTHER_ORG }, {}],
      [
        'without metadata',
        { metadataId: null },
        { response: { title: 'Metadata not found' } },
      ],
    ])('answers 404 for an asset %s', async (_name, values, detail) => {
      const routes = createRoutes();
      routes.add({ id: SOURCE, ...values });

      await expect(refresh(routes)).rejects.toMatchObject({
        status: 404,
        ...detail,
      });

      expect(routes.files.read).toEqual([]);
    });
  });

  describe('renaming', () => {
    const rename = (routes: Routes) =>
      routes.controller.updateMetadata(request, SOURCE, user, {
        description: 'Updated Description',
        label: 'Updated Label',
      });

    it('stores the new label and description', async () => {
      const routes = createRoutes();
      const asset = routes.add({ id: SOURCE });

      const response = await rename(routes);

      expect(routes.metadataOf(asset)).toMatchObject({
        description: 'Updated Description',
        label: 'Updated Label',
      });
      expect(response.data).toMatchObject({ id: SOURCE });
      expect(routes.cache.invalidated).toEqual([['ingredients']]);
    });

    it.each([
      ['of another organization', { organizationId: OTHER_ORG }],
      ['without metadata', { metadataId: null }],
    ])('answers 404 for an asset %s', async (_name, values) => {
      const routes = createRoutes();
      routes.add({ id: SOURCE, ...values });

      await expect(rename(routes)).rejects.toMatchObject({ status: 404 });
    });
  });

  describe('deleting', () => {
    const remove = (routes: Routes) =>
      routes.controller.deleteIngredient(request, user, SOURCE);

    it('trashes an asset the caller may edit', async () => {
      const routes = createRoutes();
      const asset = routes.add({ id: SOURCE });

      const response = await remove(routes);

      expect(asset.isDeleted).toBe(true);
      expect(response.data).toMatchObject({ id: SOURCE });
      expect(routes.cache.invalidated).toEqual([
        ['ingredients', 'images', 'videos'],
      ]);
    });

    it('still answers when the list cache cannot be cleared', async () => {
      const routes = createRoutes();
      const asset = routes.add({ id: SOURCE });
      routes.cache.isDown = true;

      await expect(remove(routes)).resolves.toMatchObject({
        data: { id: SOURCE },
      });
      expect(asset.isDeleted).toBe(true);
    });

    it.each([
      ['of another member', { userId: OTHER_USER }],
      ['of another organization', { organizationId: OTHER_ORG }],
    ])('answers 404 for an asset %s and keeps it', async (_name, values) => {
      const routes = createRoutes();
      const asset = routes.add({ id: SOURCE, ...values });

      await expect(remove(routes)).rejects.toMatchObject({ status: 404 });

      expect(asset.isDeleted).toBe(false);
      expect(routes.cache.invalidated).toEqual([]);
    });

    it.each([
      { role: MemberRole.ADMIN, isSharedTrashed: true },
      { role: MemberRole.CREATOR, isSharedTrashed: false },
    ])(
      'trashes the assets of a selection a member with the $role role manages and reports the rest',
      async ({ isSharedTrashed, role }) => {
        const routes = createRoutes();
        routes.join(role);
        const own = routes.add();
        const shared = routes.add({
          scope: AssetScope.BRAND,
          userId: OTHER_USER,
        });
        const hidden = routes.add({ userId: OTHER_USER });
        const theirs = routes.add({ organizationId: OTHER_ORG });
        const ids = [own, shared, hidden, theirs].map(({ id }) => String(id));

        const result = await routes.controller.bulkDelete(user, { ids });

        expect(result).toMatchObject(
          isSharedTrashed
            ? {
                deleted: [own.id, shared.id],
                failed: [hidden.id, theirs.id],
                message:
                  'Successfully deleted 2 ingredient(s), failed to delete 2',
              }
            : {
                deleted: [own.id],
                failed: [shared.id, hidden.id, theirs.id],
                message:
                  'Successfully deleted 1 ingredient(s), failed to delete 3',
              },
        );
        expect(routes.ingredients().map(({ isDeleted }) => isDeleted)).toEqual([
          true,
          isSharedTrashed,
          false,
          false,
        ]);
        expect(routes.cache.invalidated).toEqual([['ingredients']]);
      },
    );

    it('leaves the list cache alone when a selection trashes nothing', async () => {
      const routes = createRoutes();
      const theirs = routes.add({ organizationId: OTHER_ORG });

      await expect(
        routes.controller.bulkDelete(user, { ids: [String(theirs.id)] }),
      ).resolves.toMatchObject({ deleted: [], failed: [theirs.id] });

      expect(routes.cache.invalidated).toEqual([]);
    });
  });
});
