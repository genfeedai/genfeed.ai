import { randomUUID } from 'node:crypto';
import { CredentialCryptoService } from '@api/collections/credentials/services/credential-crypto.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { ProviderAccountPurgeService } from '@api/collections/credentials/services/provider-account-purge.service';
import {
  CredentialPlatform,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import type { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: use an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

/**
 * The refresh of an X token disconnects a channel only while the credential is
 * still the row it read (#11699). This proves against Postgres that the match
 * on `updatedAt` holds to the millisecond and that a write in between wins.
 */
describe.skipIf(!connectionString)(
  'CredentialsService.patchIfUnchanged PostgreSQL',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!prisma) throw new Error('A test database is required');
      return prisma;
    };

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    function service(): CredentialsService {
      const accessBootstrapCache = {
        invalidateForOrganization: vi.fn().mockResolvedValue(undefined),
      };
      return new CredentialsService(
        database() as never,
        {
          debug: vi.fn(),
          error: vi.fn(),
          log: vi.fn(),
          warn: vi.fn(),
        } as never,
        new CredentialCryptoService(
          asConfigService({
            tokenEncryptionKey: 'test-encryption-key-for-testing-only',
          }),
        ),
        { uploadToS3: vi.fn() } as never,
        new ProviderAccountPurgeService(
          database() as never,
          accessBootstrapCache as never,
        ),
        { emit: vi.fn() } as unknown as EventEmitter2,
        accessBootstrapCache as never,
      );
    }

    async function connectedCredential() {
      const suffix = randomUUID();
      const userId = `pin-user-${suffix}`;
      const organizationId = `pin-org-${suffix}`;
      const brandId = `pin-brand-${suffix}`;
      const id = `pin-${suffix}`;
      const db = database();
      await db.user.create({ data: { handle: userId, id: userId } });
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
          label: brandId,
          organizationId,
          slug: brandId,
          userId,
        },
      });
      const row = await db.credential.create({
        data: {
          brandId,
          id,
          isConnected: true,
          organizationId,
          platform:
            toPrismaCredentialPlatform(CredentialPlatform.TWITTER) ?? 'TWITTER',
          userId,
        },
      });
      return { id, organizationId, updatedAt: row.updatedAt };
    }

    const isConnected = async (id: string) =>
      (await database().credential.findUniqueOrThrow({ where: { id } }))
        .isConnected;

    it('disconnects a credential nobody wrote since it was read', async () => {
      const { id, organizationId, updatedAt } = await connectedCredential();

      const written = await service().patchIfUnchanged(
        id,
        organizationId,
        updatedAt,
        { isConnected: false },
      );

      expect(written).toBe(true);
      expect(await isConnected(id)).toBe(false);
    });

    it('leaves a credential another worker wrote after it was read', async () => {
      const { id, organizationId, updatedAt } = await connectedCredential();
      await service().patch(id, { accessToken: 'refreshed-by-the-peer' });

      const written = await service().patchIfUnchanged(
        id,
        organizationId,
        updatedAt,
        { isConnected: false },
      );

      expect(written).toBe(false);
      expect(await isConnected(id)).toBe(true);
    });

    it('does not touch a credential of another organization', async () => {
      const { id, updatedAt } = await connectedCredential();

      const written = await service().patchIfUnchanged(
        id,
        'another-organization',
        updatedAt,
        { isConnected: false },
      );

      expect(written).toBe(false);
      expect(await isConnected(id)).toBe(true);
    });
  },
);
