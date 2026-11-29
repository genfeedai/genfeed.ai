import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@genfeedai/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: CI provisions this fully migrated, disposable database
// for the *.postgres.spec.ts suites. Never DATABASE_URL, never a shared server.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/test/i.test(url.pathname)
  ) {
    throw new Error('Credential scope proof needs a disposable local database');
  }
}

describe.skipIf(!connectionString)(
  'a record only links a credential of its own organization, against a fully migrated PostgreSQL',
  () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    });

    const suffix = randomUUID();
    const ids = {
      brandA: `brand-a-${suffix}`,
      brandB: `brand-b-${suffix}`,
      credentialA: `cred-a-${suffix}`,
      credentialB: `cred-b-${suffix}`,
      orgA: `org-a-${suffix}`,
      orgB: `org-b-${suffix}`,
      userA: `user-a-${suffix}`,
      userB: `user-b-${suffix}`,
    };
    let postA = '';

    beforeAll(async () => {
      for (const side of ['A', 'B'] as const) {
        const userId = ids[`user${side}`];
        const organizationId = ids[`org${side}`];
        const brandId = ids[`brand${side}`];
        await prisma.user.create({ data: { handle: userId, id: userId } });
        await prisma.organization.create({
          data: {
            id: organizationId,
            label: organizationId,
            slug: organizationId,
            userId,
          },
        });
        await prisma.brand.create({
          data: {
            id: brandId,
            label: brandId,
            organizationId,
            slug: brandId,
            userId,
          },
        });
        await prisma.credential.create({
          data: {
            brandId,
            id: ids[`credential${side}`],
            organizationId,
            platform: 'INSTAGRAM',
            userId,
          },
        });
      }
      postA = (
        await prisma.post.create({
          data: {
            brandId: ids.brandA,
            credentialId: ids.credentialA,
            description: 'Post of organization A',
            organizationId: ids.orgA,
            userId: ids.userA,
          },
        })
      ).id;
    });
    afterAll(async () => {
      await prisma.$disconnect();
    });

    const storedCredential = async (): Promise<string | null> =>
      (
        await prisma.post.findUniqueOrThrow({
          select: { credentialId: true },
          where: { id: postA },
        })
      ).credentialId;

    it('has the database refuse a post that points at a credential of another organization', async () => {
      await expect(
        prisma.post.update({
          data: { credentialId: ids.credentialB },
          where: { id: postA },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.post.create({
          data: {
            brandId: ids.brandA,
            credentialId: ids.credentialB,
            description: 'Cross-organization credential',
            organizationId: ids.orgA,
            userId: ids.userA,
          },
        }),
      ).rejects.toThrow();

      expect(await storedCredential()).toBe(ids.credentialA);
    });

    it('keeps accepting a credential of its own organization, and a post without one', async () => {
      await prisma.post.update({
        data: { credentialId: null },
        where: { id: postA },
      });
      expect(await storedCredential()).toBeNull();

      await prisma.post.update({
        data: { credentialId: ids.credentialA },
        where: { id: postA },
      });
      expect(await storedCredential()).toBe(ids.credentialA);
    });

    it('refuses to hard-delete a credential a post still points at', async () => {
      await expect(
        prisma.credential.delete({ where: { id: ids.credentialA } }),
      ).rejects.toThrow();

      expect(await storedCredential()).toBe(ids.credentialA);
    });

    it('scopes every table that points at a credential by its organization', async () => {
      const unscoped = await prisma.$queryRaw<{ conrelid: string }[]>`
        SELECT conrelid::regclass::text AS conrelid
        FROM pg_constraint
        WHERE contype = 'f'
          AND confrelid = 'credentials'::regclass
          AND array_length(conkey, 1) = 1
          AND conrelid::regclass::text <> 'credentials'
          -- implicit many-to-many join tables carry no organization column
          AND conrelid::regclass::text NOT LIKE '\\_%'
        ORDER BY 1`;

      expect(unscoped.map((row) => row.conrelid)).toEqual([]);
    });
  },
);
