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

    // The refusal has to come from the foreign key, not from any other failure.
    const refusedByForeignKey = async (write: Promise<unknown>) => {
      const error = await write.then(
        () => null,
        (caught: unknown) => caught,
      );
      expect(error).toMatchObject({ code: 'P2003' });
      expect(JSON.stringify(error)).toContain('posts_credential_org_fkey');
    };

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
      await refusedByForeignKey(
        prisma.post.update({
          data: { credentialId: ids.credentialB },
          where: { id: postA },
        }),
      );
      await refusedByForeignKey(
        prisma.post.create({
          data: {
            brandId: ids.brandA,
            credentialId: ids.credentialB,
            description: 'Cross-organization credential',
            organizationId: ids.orgA,
            userId: ids.userA,
          },
        }),
      );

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
      await refusedByForeignKey(
        prisma.credential.delete({ where: { id: ids.credentialA } }),
      );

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

    // Tables with a credentialId column that this key does not cover, and why.
    const notKeyedToCredentials = [
      // Scoped through post_exposure_observations, whose key to credentials
      // also carries brandId.
      'breakout_baseline_receipts',
      'breakout_response_outputs',
      'breakout_responses',
      'post_exposure_observations',
      // Plain string columns with no relation to credentials yet.
      'content_learning_operations',
      'crun_generation_tasks',
      'saved_ads',
    ];

    it('gives every table with a credentialId column a key from (credentialId, organizationId) to credentials (id, organizationId)', async () => {
      const unkeyed = await prisma.$queryRaw<{ child: string }[]>`
        SELECT c.table_name AS child
        FROM information_schema.columns c
        WHERE c.table_schema = 'public'
          AND c.column_name = 'credentialId'
          AND c.table_name <> 'credentials'
          AND EXISTS (
            SELECT 1 FROM information_schema.columns o
            WHERE o.table_schema = 'public'
              AND o.table_name = c.table_name
              AND o.column_name = 'organizationId'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pg_constraint k
            WHERE k.contype = 'f'
              AND k.conrelid = format('%I.%I', c.table_schema, c.table_name)::regclass
              AND k.confrelid = 'credentials'::regclass
              AND (
                SELECT array_agg(a.attname::text ORDER BY u.ord)
                FROM unnest(k.conkey) WITH ORDINALITY AS u(attnum, ord)
                JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = u.attnum
              ) = ARRAY['credentialId', 'organizationId']
              AND (
                SELECT array_agg(a.attname::text ORDER BY u.ord)
                FROM unnest(k.confkey) WITH ORDINALITY AS u(attnum, ord)
                JOIN pg_attribute a ON a.attrelid = k.confrelid AND a.attnum = u.attnum
              ) = ARRAY['id', 'organizationId']
          )
        ORDER BY 1`;

      expect(
        unkeyed
          .map((row) => row.child)
          .filter((child) => !notKeyedToCredentials.includes(child)),
      ).toEqual([]);
    });
  },
);
