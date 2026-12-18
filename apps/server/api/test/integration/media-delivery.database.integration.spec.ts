import { generateKeyPairSync } from 'node:crypto';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { mediaSourceIdentity } from '@api/services/media-urls/media-delivery-policy.util';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { TargetExecutionState } from '@genfeedai/contracts';
import { PRISMA_MODEL_METADATA, PrismaClient } from '@genfeedai/prisma';
import { testId } from '@helpers/testing/test-id.helper';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { tenantModelsFromMetadata } from '@libs/prisma/discover-tenant-models';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { createTenantGuardExtension } from '@libs/prisma/tenant-guard.extension';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => true,
}));

// Explicit opt-in only: never fall back to a shared or production DATABASE_URL.
const databaseUrl = process.env.MEDIA_DELIVERY_TEST_DATABASE_URL;
if (databaseUrl) {
  const parsed = new URL(databaseUrl);
  if (
    !['postgres:', 'postgresql:'].includes(parsed.protocol) ||
    !['localhost', '127.0.0.1'].includes(parsed.hostname) ||
    parsed.pathname !== '/media_delivery_4895_test' ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error(
      'Media integration requires its dedicated loopback test database',
    );
  }
}

const ownerId = testId('media-db-owner');
const freeOrg = testId('media-db-org', 1);
const paidOrg = testId('media-db-org', 2);
const freeImage = testId('media-db-image', 1);
const paidImage = testId('media-db-image', 2);
const deletedImage = testId('media-db-image', 3);
const usedDeletedImage = testId('media-db-image', 4);
const freeBrand = testId('media-db-brand', 1);
const scheduledPost = testId('media-db-post', 1);
const sourceKey = ' ingredients/images/opaque%2F?#token.png ';
const freeScope = { organizationId: freeOrg, userId: ownerId };

function guardedClient(db: PrismaClient) {
  return db.$extends(
    createTenantGuardExtension({
      isCloud: true,
      tenantModelNames: new Set(
        tenantModelsFromMetadata(PRISMA_MODEL_METADATA).map(
          ({ model }) => model,
        ),
      ),
    }),
  );
}

describe.skipIf(!databaseUrl)(
  'media issuer with migrated PostgreSQL and production tenant guard',
  () => {
    let db: PrismaClient;
    let guarded: ReturnType<typeof guardedClient>;
    let issuer: AuthorizedMediaUrlService;
    let urls: MediaUrlService;

    beforeAll(async () => {
      db = new PrismaClient({
        adapter: new PrismaPg({ connectionString: databaseUrl, max: 2 }),
      });
      await db.$connect();
      await db.user.create({
        data: { id: ownerId, handle: 'media-db-owner-4895' },
      });
      for (const [id, subscriptionTier] of [
        [freeOrg, 'free'],
        [paidOrg, 'scale'],
      ] as const) {
        await db.organization.create({
          data: {
            id,
            userId: ownerId,
            label: 'Media integration',
            slug: `media-4895-${subscriptionTier}`,
          },
        });
        await db.organizationSetting.create({
          data: { organizationId: id, subscriptionTier },
        });
      }
      await db.ingredient.createMany({
        data: [
          {
            id: freeImage,
            organizationId: freeOrg,
            userId: ownerId,
            s3Key: sourceKey,
            category: 'IMAGE',
            mimeType: 'image/png',
          },
          {
            id: paidImage,
            organizationId: paidOrg,
            userId: ownerId,
            s3Key: sourceKey,
            category: 'IMAGE',
            mimeType: 'image/png',
          },
          {
            id: deletedImage,
            organizationId: freeOrg,
            userId: ownerId,
            s3Key: sourceKey,
            isDeleted: true,
          },
          {
            id: usedDeletedImage,
            organizationId: freeOrg,
            userId: ownerId,
            s3Key: sourceKey,
            isDeleted: true,
          },
        ],
      });
      await db.brand.create({
        data: {
          id: freeBrand,
          label: 'Media integration',
          organizationId: freeOrg,
          slug: 'media-db-brand-4895',
        },
      });
      await db.post.create({
        data: {
          brandId: freeBrand,
          description: 'Uses a deleted Library asset',
          id: scheduledPost,
          ingredientLinks: {
            create: { ingredientId: usedDeletedImage, position: 0 },
          },
          organizationId: freeOrg,
          targetExecutionState: TargetExecutionState.SCHEDULED,
          targetSettings: {},
          userId: ownerId,
        },
      });
      guarded = guardedClient(db);
      const { privateKey } = generateKeyPairSync('rsa', {
        modulusLength: 2048,
      });
      const config = asConfigService({
        isAuthorizedMediaDeliveryEnabled: true,
        isCdnSigningEnabled: true,
        mediaUrlConfig: {
          cdnUrl: 'https://media.test',
          isAuthorizationRequired: true,
          signing: {
            keyPairId: 'MEDIA-TEST',
            privateKey: privateKey
              .export({ type: 'pkcs8', format: 'pem' })
              .toString(),
            ttlSeconds: 30,
          },
        },
      });
      urls = new MediaUrlService(config);
      vi.spyOn(urls, 'buildUrl');
      issuer = new AuthorizedMediaUrlService(
        asPrismaService(guarded),
        config,
        urls,
        createMockLogger(),
      );
    });
    beforeEach(() => vi.clearAllMocks());
    afterAll(async () => {
      if (!db) return;
      try {
        await db.mediaDeliveryVariant.deleteMany({
          where: { organizationId: { in: [freeOrg, paidOrg] } },
        });
        await db.postIngredient.deleteMany({
          where: { organizationId: freeOrg },
        });
        await db.post.deleteMany({ where: { organizationId: freeOrg } });
        await db.brand.deleteMany({ where: { organizationId: freeOrg } });
        await db.ingredient.deleteMany({
          where: {
            id: { in: [freeImage, paidImage, deletedImage, usedDeletedImage] },
          },
        });
        await db.organizationSetting.deleteMany({
          where: { organizationId: { in: [freeOrg, paidOrg] } },
        });
        await db.organization.deleteMany({
          where: { id: { in: [freeOrg, paidOrg] } },
        });
        await db.user.deleteMany({ where: { id: ownerId } });
      } finally {
        await db.$disconnect();
      }
    });

    it('denies foreign/deleted records and signs the caller own original through actual scoped database reads', async () => {
      await runWithTenantContext({ organizationId: freeOrg }, async () => {
        await expect(
          issuer.issueOriginal(freeScope, paidImage),
        ).rejects.toThrow('unavailable');
        await expect(
          issuer.issueOriginal(freeScope, deletedImage),
        ).rejects.toThrow('unavailable');
        expect(urls.buildUrl).not.toHaveBeenCalled();
        const [projection] = await issuer.projectIngredients(freeScope, [
          freeImage,
        ]);
        expect(projection.grant).toMatchObject({ state: 'READY' });
        expect(urls.buildUrl).toHaveBeenCalledWith(sourceKey);
      });
    });

    it('keeps a deleted asset on the post that uses it and nowhere else', async () => {
      await runWithTenantContext({ organizationId: freeOrg }, async () => {
        const urlsById = await issuer.issuePostPublish(freeOrg, [
          freeImage,
          usedDeletedImage,
        ]);
        expect([...urlsById.keys()].sort()).toEqual(
          [freeImage, usedDeletedImage].sort(),
        );
        const projections = await issuer.projectIngredients(freeScope, [
          usedDeletedImage,
          deletedImage,
        ]);
        expect(projections.map(({ ingredientId }) => ingredientId)).toEqual([
          usedDeletedImage,
        ]);

        await expect(
          issuer.issueExecutionUrls(freeScope, [usedDeletedImage]),
        ).rejects.toThrow('unavailable');
        await expect(
          issuer.issuePostPublish(freeOrg, [deletedImage]),
        ).rejects.toThrow('unavailable');
        await expect(
          issuer.issuePostPublish(freeOrg, [paidImage]),
        ).rejects.toThrow('unavailable');

        await db.post.update({
          data: { targetSettings: { coverImageId: deletedImage } },
          where: { id: scheduledPost },
        });
        const withCover = await issuer.issuePostPublish(freeOrg, [
          deletedImage,
        ]);
        expect(withCover.has(deletedImage)).toBe(true);

        await db.post.update({
          data: { isDeleted: true },
          where: { id: scheduledPost },
        });
        await expect(
          issuer.issuePostPublish(freeOrg, [usedDeletedImage]),
        ).rejects.toThrow('unavailable');
        await expect(
          issuer.issuePostPublish(freeOrg, [deletedImage]),
        ).rejects.toThrow('unavailable');
      });
    });

    it('issues a fresh grant for the exact raw key with a bounded expiry', async () => {
      const started = Date.now();
      const grant = await runWithTenantContext(
        { organizationId: paidOrg },
        () =>
          issuer.issueOriginal(
            { organizationId: paidOrg, userId: ownerId },
            paidImage,
          ),
      );
      const url = new URL(grant.url as string);
      expect(url.pathname).toBe(
        '/%20ingredients/images/opaque%252F%3F%23token.png%20',
      );
      expect(
        Number(url.searchParams.get('Expires')) * 1000,
      ).toBeGreaterThanOrEqual(started + 29_000);
      expect(
        Number(url.searchParams.get('Expires')) * 1000,
      ).toBeLessThanOrEqual(Date.now() + 31_000);
    });

    it('enforces variant uniqueness and SQL state/purpose constraints', async () => {
      const source = await db.ingredient.findUniqueOrThrow({
        where: { id: freeImage },
      });
      const data = {
        organizationId: freeOrg,
        ingredientId: freeImage,
        sourceIdentity: mediaSourceIdentity(source),
        sourceKey,
        sourceVersion: source.version,
        policyVersion: 1,
        purpose: 'public-share',
        state: 'READY',
        storageKey:
          'public/media/media-db-org/public-share/media-db-preview.png',
      };
      await db.mediaDeliveryVariant.create({ data });
      await expect(db.mediaDeliveryVariant.create({ data })).rejects.toThrow();
      await expect(
        db.mediaDeliveryVariant.create({
          data: { ...data, sourceIdentity: 'invalid-state', state: 'BROKEN' },
        }),
      ).rejects.toThrow();
      await expect(
        db.mediaDeliveryVariant.create({
          data: {
            ...data,
            sourceIdentity: 'invalid-purpose',
            purpose: 'original-download',
          },
        }),
      ).rejects.toThrow();
    });

    it('guards new variant reads and keeps signing the current original after a source revision', async () => {
      await runWithTenantContext({ organizationId: freeOrg }, async () => {
        await expect(
          guarded.mediaDeliveryVariant.findMany({
            where: { ingredientId: freeImage, isDeleted: false },
          }),
        ).rejects.toThrow();
        const [ready] = await issuer.projectIngredients(freeScope, [freeImage]);
        expect(ready.grant.state).toBe('READY');
        expect(new URL(ready.grant.url as string).pathname).toBe(
          '/%20ingredients/images/opaque%252F%3F%23token.png%20',
        );
        await db.ingredient.update({
          where: { id: freeImage },
          data: { version: { increment: 1 } },
        });
        const [changed] = await issuer.projectIngredients(freeScope, [
          freeImage,
        ]);
        expect(changed.grant.state).toBe('READY');
      });
    });
  },
);
