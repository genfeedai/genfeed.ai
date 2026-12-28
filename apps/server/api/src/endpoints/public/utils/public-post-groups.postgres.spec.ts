import { nonLeadPostIds } from '@api/endpoints/public/utils/public-cross-posts.util';
import { loadCommunityPostGroups } from '@api/endpoints/public/utils/public-post-groups.loader';
import { publicPostMediaWhere } from '@api/endpoints/public/utils/public-post-media.util';
import { type Prisma, PrismaClient } from '@genfeedai/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, describe, expect, it, vi } from 'vitest';

/**
 * Runs the community post listing's reads against a real, migrated PostgreSQL,
 * on the same disposable database as `public-posts-order.postgres.spec.ts`.
 * Every test runs in a transaction that is rolled back.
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

const ORG = 'org-community';
const LIVE_AT = new Date('2026-12-20T09:00:00Z');

class RollbackSignal extends Error {}

type Tx = Prisma.TransactionClient;

describe.skipIf(!connectionString)(
  'community post groups on real PostgreSQL',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    async function inRolledBackTransaction(
      work: (tx: Tx) => Promise<void>,
    ): Promise<void> {
      if (!prisma) {
        throw new Error('Public posts database is not configured.');
      }
      await prisma
        .$transaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
          await work(tx);
          throw new RollbackSignal();
        })
        .catch((error: unknown) => {
          if (!(error instanceof RollbackSignal)) {
            throw error;
          }
        });
    }

    async function brand(tx: Tx, id: string, scope: 'PUBLIC' | 'USER') {
      await tx.brand.create({
        data: { id, label: id, organizationId: ORG, scope, slug: id },
      } as Prisma.BrandCreateArgs);
    }

    async function post(
      tx: Tx,
      input: {
        brandId: string;
        categories?: ('IMAGE' | 'VIDEO')[];
        data?: Partial<Prisma.PostUncheckedCreateInput>;
        id: string;
        platform: string;
        text: string;
      },
    ) {
      await tx.post.create({
        data: {
          brandId: input.brandId,
          description: input.text,
          id: input.id,
          organizationId: ORG,
          platform: input.platform,
          publishedAt: LIVE_AT,
          targetExecutionState: 'published',
          userId: 'user-1',
          visibility: 'public',
          ...input.data,
        },
      } as Prisma.PostCreateArgs);
      for (const [position, category] of (input.categories ?? []).entries()) {
        const ingredientId = `${input.id}-media-${position}`;
        // An upload the creator never marked public in the Library.
        await tx.ingredient.create({
          data: {
            category,
            id: ingredientId,
            organizationId: ORG,
            scope: 'USER',
            status: 'UPLOADED',
          },
        } as Prisma.IngredientCreateArgs);
        await tx.postIngredient.create({
          data: {
            ingredientId,
            organizationId: ORG,
            position,
            postId: input.id,
          },
        });
      }
    }

    async function leads(tx: Tx, media?: string): Promise<string[]> {
      const groups = await loadCommunityPostGroups(
        tx as never,
        publicPostMediaWhere(media),
      );
      return groups.map((group) => group.lead.id).sort();
    }

    it('files each public post under the media it carries', async () => {
      await inRolledBackTransaction(async (tx) => {
        await brand(tx, 'open', 'PUBLIC');
        const base = { brandId: 'open', platform: 'twitter' };
        await post(tx, {
          ...base,
          categories: ['VIDEO'],
          id: 'reel',
          text: 'a',
        });
        await post(tx, {
          ...base,
          categories: ['IMAGE'],
          id: 'photo',
          text: 'b',
        });
        await post(tx, {
          ...base,
          categories: ['IMAGE', 'VIDEO'],
          id: 'mixed',
          text: 'c',
        });
        await post(tx, { ...base, id: 'words', text: 'd' });

        expect(await leads(tx, 'video')).toEqual(['mixed', 'reel']);
        expect(await leads(tx, 'image')).toEqual(['photo']);
        expect(await leads(tx, 'any')).toEqual(['mixed', 'photo', 'reel']);
        expect(await leads(tx)).toEqual(['mixed', 'photo', 'reel', 'words']);
      });
    });

    it('never reads a post that is not public', async () => {
      await inRolledBackTransaction(async (tx) => {
        await brand(tx, 'open', 'PUBLIC');
        await brand(tx, 'closed', 'USER');
        const base = { categories: ['VIDEO' as const], platform: 'twitter' };
        await post(tx, { ...base, brandId: 'open', id: 'shown', text: 'a' });
        await post(tx, { ...base, brandId: 'closed', id: 'closed', text: 'b' });
        const hidden: Record<
          string,
          Partial<Prisma.PostUncheckedCreateInput>
        > = {
          deleted: { isDeleted: true },
          draft: { targetExecutionState: 'draft' },
          hidden: { isHiddenFromProfile: true },
          private: { visibility: 'private' },
          removed: { removedFromPlatformAt: LIVE_AT },
        };
        for (const [id, data] of Object.entries(hidden)) {
          await post(tx, { ...base, brandId: 'open', data, id, text: id });
        }

        expect(await leads(tx, 'video')).toEqual(['shown']);
      });
    });

    it('lists a post once, through a copy that has the video', async () => {
      await inRolledBackTransaction(async (tx) => {
        await brand(tx, 'one', 'PUBLIC');
        await brand(tx, 'two', 'PUBLIC');
        const text = 'Shipped the new studio today';
        await post(tx, {
          brandId: 'one',
          data: { publishedAt: new Date('2026-12-20T08:00:00Z') },
          id: 'one-x-text',
          platform: 'twitter',
          text,
        });
        await post(tx, {
          brandId: 'one',
          categories: ['VIDEO'],
          id: 'one-instagram',
          platform: 'instagram',
          text,
        });
        await post(tx, {
          brandId: 'two',
          categories: ['VIDEO'],
          id: 'two-tiktok',
          platform: 'tiktok',
          text,
        });

        expect(await leads(tx, 'video')).toEqual([
          'one-instagram',
          'two-tiktok',
        ]);
        const all = await loadCommunityPostGroups(tx as never);
        expect(nonLeadPostIds(all)).toEqual(['one-instagram']);
      });
    });
  },
);
