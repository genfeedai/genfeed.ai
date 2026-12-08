import { randomUUID } from 'node:crypto';
import {
  assertUploadedStorageWithinQuota,
  readUploadedStorageBytes,
  UPLOADED_STORAGE_QUOTA_BYTES,
  UploadedStorageQuotaExceededException,
} from '@api/collections/ingredients/utils/uploaded-storage-quota.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
const MEGABYTE = 1024 * 1024;

describe.skipIf(!connectionString)(
  'uploaded storage quota (PostgreSQL)',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!prisma) throw new Error('A test database URL is required');
      return prisma;
    };
    const asService = () => database() as unknown as PrismaService;
    let suffix: string;
    let userId: string;
    let organizationId: string;
    let otherOrganizationId: string;
    let billingAccountId: string;
    let otherBillingAccountId: string;

    async function seedOrganization(id: string, billingId: string) {
      await database().billingAccount.create({ data: { id: billingId } });
      await database().organization.create({
        data: { billingAccountId: billingId, id, label: id, slug: id, userId },
      });
    }

    async function seedIngredient(input: {
      fileSize?: number;
      isDeleted?: boolean;
      metadataSize?: number;
      organization?: string;
      origin?: IngredientOrigin;
    }) {
      const metadata =
        input.metadataSize === undefined
          ? null
          : await database().metadata.create({
              data: {
                extension: MetadataExtension.MP4,
                label: 'upload',
                size: input.metadataSize,
              },
            });
      await database().ingredient.create({
        data: {
          category: IngredientCategory.VIDEO,
          ...(input.fileSize === undefined ? {} : { fileSize: input.fileSize }),
          isDeleted: input.isDeleted ?? false,
          ...(metadata ? { metadataId: metadata.id } : {}),
          organizationId: input.organization ?? organizationId,
          origin: input.origin ?? IngredientOrigin.UPLOADED,
          status: IngredientStatus.UPLOADED,
          userId,
        },
      });
    }

    /** `fileSize` is a 32-bit column, so large totals are spread over rows. */
    async function seedUploadedBytes(total: number) {
      const perRow = 2_000_000_000;
      for (let left = total; left > 0; left -= perRow) {
        await seedIngredient({ fileSize: Math.min(perRow, left) });
      }
    }

    beforeEach(async () => {
      suffix = randomUUID();
      userId = `usq-user-${suffix}`;
      organizationId = `usq-org-${suffix}`;
      otherOrganizationId = `usq-other-${suffix}`;
      billingAccountId = `usq-billing-${suffix}`;
      otherBillingAccountId = `usq-other-billing-${suffix}`;
      await database().user.create({ data: { handle: userId, id: userId } });
      await seedOrganization(organizationId, billingAccountId);
      await seedOrganization(otherOrganizationId, otherBillingAccountId);
    });

    afterEach(async () => {
      if (!suffix) return;
      const db = database();
      const ids = [organizationId, otherOrganizationId];
      const metadataIds = (
        await db.ingredient.findMany({
          select: { metadataId: true },
          where: { organizationId: { in: ids } },
        })
      ).flatMap((row) => (row.metadataId ? [row.metadataId] : []));
      await db.ingredient.deleteMany({
        where: { organizationId: { in: ids } },
      });
      await db.metadata.deleteMany({ where: { id: { in: metadataIds } } });
      await db.organization.deleteMany({ where: { id: { in: ids } } });
      await db.billingAccount.deleteMany({
        where: { id: { in: [billingAccountId, otherBillingAccountId] } },
      });
      await db.user.deleteMany({ where: { id: userId } });
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    it('adds up live uploads, falling back to the metadata size', async () => {
      await seedIngredient({ fileSize: 10 * MEGABYTE });
      await seedIngredient({ metadataSize: 5 * MEGABYTE });
      await seedIngredient({
        fileSize: 2 * MEGABYTE,
        metadataSize: 99 * MEGABYTE,
      });

      expect(await readUploadedStorageBytes(asService(), organizationId)).toBe(
        17 * MEGABYTE,
      );
    });

    it('leaves out generated media, trashed uploads and other organizations', async () => {
      await seedIngredient({ fileSize: MEGABYTE });
      await seedIngredient({
        fileSize: 40 * MEGABYTE,
        origin: IngredientOrigin.GENERATED,
      });
      await seedIngredient({ fileSize: 40 * MEGABYTE, isDeleted: true });
      await seedIngredient({
        fileSize: 40 * MEGABYTE,
        organization: otherOrganizationId,
      });

      expect(await readUploadedStorageBytes(asService(), organizationId)).toBe(
        MEGABYTE,
      );
    });

    it('admits an upload while the organization is under the ceiling', async () => {
      await seedUploadedBytes(UPLOADED_STORAGE_QUOTA_BYTES - 1);

      await expect(
        assertUploadedStorageWithinQuota(asService(), organizationId),
      ).resolves.toBeUndefined();
    });

    it('refuses an upload once the ceiling is reached, with a 413', async () => {
      await seedUploadedBytes(UPLOADED_STORAGE_QUOTA_BYTES);

      const attempt = assertUploadedStorageWithinQuota(
        asService(),
        organizationId,
      );

      await expect(attempt).rejects.toBeInstanceOf(
        UploadedStorageQuotaExceededException,
      );
      await expect(attempt).rejects.toMatchObject({ status: 413 });
      await expect(
        assertUploadedStorageWithinQuota(asService(), otherOrganizationId),
      ).resolves.toBeUndefined();
    });
  },
);
