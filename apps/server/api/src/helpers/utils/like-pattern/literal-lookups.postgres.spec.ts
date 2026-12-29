import { randomUUID } from 'node:crypto';
import { ArticleContentPersistenceService } from '@api/collections/articles/services/article-content-persistence.service';
import type { BrandsService } from '@api/collections/brands/services/brands.service';
import { CreatorDirectoryService } from '@api/collections/creator-payments/services/creator-directory.service';
import type { CredentialCryptoService } from '@api/collections/credentials/services/credential-crypto.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import type { ProviderAccountPurgeService } from '@api/collections/credentials/services/provider-account-purge.service';
import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { outlierBlockKey } from '@api/collections/outlier-library/outlier-creator-block.util';
import { OutlierLibraryService } from '@api/collections/outlier-library/services/outlier-library.service';
import { TagsService } from '@api/collections/tags/services/tags.service';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { PublicBrandsController } from '@api/endpoints/public/controllers/brands/public.brands.controller';
import { Platform } from '@genfeedai/contracts';
import { AssetScope, type Prisma, PrismaClient } from '@genfeedai/prisma';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Request } from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'stored value lookups with `_` and `%` (PostgreSQL)',
  () => {
    const client = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!client) throw new Error('A test database URL is required');
      return client;
    };
    const logger = createMockLogger();
    const suffix = randomUUID().replaceAll('-', '');
    const userId = `literal-user-${suffix}`;
    const organizationId = `literal-org-${suffix}`;
    const brandId = `literal-brand-${suffix}`;
    const brandSlug = `literal-${suffix}`;

    const tagsService = () =>
      new TagsService(asPrismaService(database()), logger);

    beforeAll(async () => {
      const db = database();
      await db.user.create({
        data: { firstName: 'Ada', handle: userId, id: userId },
      });
      await db.organization.create({
        data: {
          id: organizationId,
          label: organizationId,
          slug: organizationId,
          userId,
        },
      });
      await db.brand.create({
        data: {
          id: brandId,
          label: 'Literal',
          organizationId,
          scope: AssetScope.PUBLIC,
          slug: brandSlug,
          userId,
        },
      });
    });

    afterAll(async () => {
      if (!client) return;
      const scoped = { organizationId };
      await client.tag.deleteMany({ where: scoped });
      await client.credential.deleteMany({ where: scoped });
      await client.ingredient.deleteMany({ where: scoped });
      await client.brand.deleteMany({ where: scoped });
      await client.organization.deleteMany({ where: { id: organizationId } });
      await client.user.deleteMany({ where: { id: userId } });
      await client.outlierCreator.deleteMany({
        where: { externalId: { contains: suffix } },
      });
      await client.$disconnect();
    });

    it('finds a public creator only by the handle as written', async () => {
      const directory = new CreatorDirectoryService(
        asPrismaService(database()),
      );

      await expect(
        directory.findPublicCreator(`literal_${suffix}`),
      ).rejects.toThrow('not found');
      await expect(directory.findPublicCreator('%')).rejects.toThrow(
        'not found',
      );
      await expect(
        directory.findPublicCreator(`@${brandSlug.toUpperCase()}`),
      ).resolves.toMatchObject({ id: brandId });
    });

    it('answers a public brand slug request only for that slug', async () => {
      const controller = new PublicBrandsController(
        {} as never,
        {
          findOneBySlug: (where: Prisma.BrandWhereInput) =>
            database().brand.findFirst({ where }),
        } as unknown as BrandsService,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        logger,
        {} as never,
        {} as never,
      );

      await expect(
        controller.findOneBySlug({} as Request, `literal_${suffix}`),
      ).resolves.toEqual({ data: null, message: 'Brand not found' });
    });

    it('treats a tag label as text', async () => {
      const tag = await database().tag.create({
        data: {
          brandId,
          label: `100 percent ${suffix}`,
          organizationId,
          userId,
        },
      });
      const scope = { brandId, organizationId };

      await expect(
        tagsService().findByLabelInScope({ ...scope, label: '100%' }),
      ).resolves.toBeNull();
      await expect(
        tagsService().findByLabelInScope({
          ...scope,
          label: tag.label.toUpperCase(),
        }),
      ).resolves.toMatchObject({ id: tag.id });
    });

    it('does not reuse another label for a generated article tag', async () => {
      const other = await database().tag.create({
        data: { brandId, label: `axb ${suffix}`, organizationId, userId },
      });
      const createArticle = vi.fn().mockResolvedValue({ id: 'article' });

      await new ArticleContentPersistenceService(
        logger,
        tagsService(),
      ).persistGeneratedArticle({
        brandId,
        category: 'post',
        createArticleFn: createArticle,
        draft: {
          content: '<h2>Heading</h2><p>Body text.</p>',
          label: 'Title',
          summary: 'Summary',
        },
        organizationId,
        slug: `literal-article-${suffix}`,
        tagLabels: [`a_b ${suffix}`],
        userId,
      } as unknown as Parameters<
        ArticleContentPersistenceService['persistGeneratedArticle']
      >[0]);

      expect(createArticle.mock.calls[0]?.[0].tags).toEqual([
        expect.not.stringMatching(other.id),
      ]);
    });

    it('matches a connected account handle as text', async () => {
      await database().credential.create({
        data: {
          brandId,
          externalHandle: `janexdoe${suffix}`,
          isConnected: true,
          organizationId,
          platform: 'TWITTER',
          userId,
        },
      });
      const credentials = new CredentialsService(
        asPrismaService(database()),
        logger,
        {
          decryptCredential: (value: unknown) => value,
        } as unknown as CredentialCryptoService,
        {} as never,
        {} as unknown as ProviderAccountPurgeService,
        {} as never,
        {} as never,
      );

      await expect(
        credentials.findConnectedByHandle(`@jane_doe${suffix}`, organizationId),
      ).resolves.toEqual([]);
      await expect(
        credentials.findConnectedByHandle(`@jane${suffix}`, organizationId),
      ).resolves.toEqual([]);
      await expect(
        credentials.findConnectedByHandle(`@JaneXDoe${suffix}`, organizationId),
      ).resolves.toMatchObject([{ brandId }]);
    });

    it('matches a stored file name as text', async () => {
      const storedName = `aaaaaaaaaaaaXbbbbbbbbbbbb${suffix}`;
      await database().ingredient.create({
        data: {
          brandId,
          category: 'IMAGE',
          organizationId,
          s3Key: `ingredients/images/${storedName}`,
          userId,
        },
      });
      const helper = new WorkflowEngineExecutorHelperService(
        {} as ConfigService,
        undefined,
        undefined,
        {
          findOne: (where: Prisma.IngredientWhereInput) =>
            database().ingredient.findFirst({ where }),
        } as unknown as IngredientsService,
      );

      await expect(
        helper.hasOrganizationAsset(
          storedName.replace('X', '_'),
          organizationId,
        ),
      ).resolves.toBe(false);
      await expect(
        helper.hasOrganizationAsset(storedName, organizationId),
      ).resolves.toBe(true);
    });

    it('removes and reads only the named outlier creator', async () => {
      const library = new OutlierLibraryService(asPrismaService(database()), {
        deleteFiles: async () => undefined,
        store: async () => undefined,
      } as never);
      const lookAlike = await database().outlierCreator.create({
        data: {
          externalId: `janexdoe${suffix}`,
          handle: `janexdoe${suffix}`,
          lastReadAt: new Date(),
          medianViews: 100,
          platform: 'twitter',
          sampleSize: 50,
          status: 'active',
        },
      });
      const handle = `jane_doe${suffix}`;

      await expect(
        library.listCreatorBaselines(Platform.TWITTER, [handle]),
      ).resolves.toEqual([]);
      await library.removeCreator({ handle, platform: Platform.TWITTER });

      await expect(
        database().outlierCreator.findUnique({ where: { id: lookAlike.id } }),
      ).resolves.toMatchObject({ isDeleted: false, status: 'active' });
      await database().outlierCreator.deleteMany({
        where: { externalId: outlierBlockKey('twitter', handle) },
      });
    });
  },
);
