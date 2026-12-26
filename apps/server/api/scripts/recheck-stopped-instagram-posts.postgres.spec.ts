import { type Prisma, PrismaClient } from '@genfeedai/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  type RecheckArgs,
  recheckStoppedInstagramPosts,
  workspaceRef,
} from './recheck-stopped-instagram-posts';

/**
 * Runs against the disposable, migrated database of the public posts order spec
 * (PUBLIC_POSTS_ORDER_TEST_DATABASE_URL). Every test runs in a transaction that
 * is rolled back, with foreign keys relaxed for its rows.
 */
vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

const connectionString = process.env.PUBLIC_POSTS_ORDER_TEST_DATABASE_URL;
if (connectionString !== undefined) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    !url.pathname.startsWith('/public_posts_order')
  ) {
    throw new Error('A disposable local public-posts database is required.');
  }
}

class RollbackSignal extends Error {}

const NOW = new Date('2026-12-26T12:00:00.000Z');
const LATER = new Date('2027-06-01T00:00:00.000Z');
const STOPPED = {
  code: 'analytics.collection_failed',
  isRetryable: false,
  message: 'Media does not exist',
};

function args(overrides: Partial<RecheckArgs> = {}): RecheckArgs {
  return {
    isLive: true,
    ownerEmail: 'owner@example.com',
    workspaceRefs: [workspaceRef('org-own')],
    ...overrides,
  };
}

describe.skipIf(!connectionString)(
  'recheck of stopped Instagram posts on real PostgreSQL',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    async function withSeededPosts(
      work: (tx: Prisma.TransactionClient) => Promise<void>,
    ): Promise<void> {
      if (!prisma) {
        throw new Error('Public posts database is not configured.');
      }
      await prisma
        .$transaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
          await seed(tx);
          await work(tx);
          throw new RollbackSignal();
        })
        .catch((error: unknown) => {
          if (!(error instanceof RollbackSignal)) {
            throw error;
          }
        });
    }

    async function seed(tx: Prisma.TransactionClient): Promise<void> {
      await tx.user.createMany({
        data: [
          { email: 'owner@example.com', handle: 'owner', id: 'user-own' },
          { email: 'other@example.com', handle: 'other', id: 'user-other' },
        ],
      });
      await tx.organization.createMany({
        data: [
          { id: 'org-own', userId: 'user-own' },
          { id: 'org-own-2', userId: 'user-own' },
          { id: 'org-other', userId: 'user-other' },
        ].map((row) => ({ ...row, label: row.id, slug: row.id })),
      });
      await tx.brand.createMany({
        data: [
          {
            id: 'brand-1',
            label: 'Brand',
            organizationId: 'org-own',
            slug: 'recheck-brand',
            userId: 'user-own',
          },
        ],
      });
      const post = (
        id: string,
        overrides: Partial<Prisma.PostCreateManyInput> = {},
      ): Prisma.PostCreateManyInput => ({
        analyticsCollectionError: STOPPED,
        analyticsCollectionState: 'failed',
        analyticsNextCollectAt: LATER,
        brandId: 'brand-1',
        credentialId: 'credential-1',
        description: id,
        externalId: id,
        id,
        isAnalyticsEnabled: false,
        organizationId: 'org-own',
        platform: 'instagram',
        targetExecutionState: 'published',
        userId: 'user-own',
        ...overrides,
      });
      await tx.post.createMany({
        data: [
          post('stopped'),
          post('stopped-own-2', { organizationId: 'org-own-2' }),
          post('stopped-other', { organizationId: 'org-other' }),
          post('owner-switched-off', {
            analyticsCollectionError: undefined,
            analyticsCollectionState: 'ready',
          }),
          post('rate-limited', {
            analyticsCollectionError: { ...STOPPED, isRetryable: true },
          }),
          post('on-x', { platform: 'twitter' }),
          post('deleted-in-genfeed', { isDeleted: true }),
        ],
      });
    }

    function states(tx: Prisma.TransactionClient) {
      return tx.post.findMany({
        orderBy: { id: 'asc' },
        where: {
          brandId: 'brand-1',
          OR: [{ isDeleted: false }, { isDeleted: true }],
        },
      });
    }

    it('lists the stopped posts of the named workspace and writes nothing on a dry run', async () => {
      await withSeededPosts(async (tx) => {
        const before = await states(tx);
        const report = await recheckStoppedInstagramPosts(
          tx,
          args({ isLive: false }),
          NOW,
        );

        expect(
          report.map(({ posts, ref, updated }) => ({
            ids: posts.map((post) => post.id),
            ref,
            updated,
          })),
        ).toEqual([
          { ids: ['stopped'], ref: workspaceRef('org-own'), updated: 0 },
        ]);
        expect(await states(tx)).toEqual(before);
      });
    });

    it('makes only those posts due again when live, and marks none as removed', async () => {
      await withSeededPosts(async (tx) => {
        const before = await states(tx);
        const [report] = await recheckStoppedInstagramPosts(tx, args(), NOW);
        const after = await states(tx);

        expect(report?.updated).toBe(1);
        expect(after.filter((post) => post.id !== 'stopped')).toEqual(
          before.filter((post) => post.id !== 'stopped'),
        );
        expect(after.find((post) => post.id === 'stopped')).toMatchObject({
          analyticsNextCollectAt: NOW,
          isAnalyticsEnabled: true,
          missingFromPlatformSince: null,
          removedFromPlatformAt: null,
        });
      });
    });

    it('changes nothing on a second live run', async () => {
      await withSeededPosts(async (tx) => {
        await recheckStoppedInstagramPosts(tx, args(), NOW);
        const before = await states(tx);
        const [second] = await recheckStoppedInstagramPosts(tx, args(), LATER);

        expect(second).toMatchObject({ posts: [], updated: 0 });
        expect(await states(tx)).toEqual(before);
      });
    });

    it("refuses the whole run when one workspace is not the owner's", async () => {
      await withSeededPosts(async (tx) => {
        const before = await states(tx);

        await expect(
          recheckStoppedInstagramPosts(
            tx,
            args({
              workspaceRefs: [
                workspaceRef('org-own'),
                workspaceRef('org-other'),
              ],
            }),
            NOW,
          ),
        ).rejects.toThrow('does not belong to the owner');
        await expect(
          recheckStoppedInstagramPosts(
            tx,
            args({ ownerEmail: 'nobody@example.com' }),
            NOW,
          ),
        ).rejects.toThrow('No active user');
        expect(await states(tx)).toEqual(before);
      });
    });
  },
);
