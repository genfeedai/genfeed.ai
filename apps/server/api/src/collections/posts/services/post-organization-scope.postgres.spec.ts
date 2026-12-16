import { randomUUID } from 'node:crypto';
import { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { PostCategory } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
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
    throw new Error('Post scope proof needs a disposable local database');
  }
}

describe.skipIf(!connectionString)(
  'a post only links records of its own organization, against a fully migrated PostgreSQL',
  () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    });
    const logger = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };
    const service = new PostsService(
      asPrismaService(prisma),
      logger as never,
      { completeMissions: vi.fn().mockResolvedValue([]) } as never,
    );

    const suffix = randomUUID();
    const ids = {
      brandA: `brand-a-${suffix}`,
      brandB: `brand-b-${suffix}`,
      globalTag: `tag-global-${suffix}`,
      articleA: `article-a-${suffix}`,
      articleB: `article-b-${suffix}`,
      mediaA: `ing-a-${suffix}`,
      mediaB: `ing-b-${suffix}`,
      orgA: `org-a-${suffix}`,
      orgB: `org-b-${suffix}`,
      personaA: `persona-a-${suffix}`,
      personaB: `persona-b-${suffix}`,
      tagA: `tag-a-${suffix}`,
      tagB: `tag-b-${suffix}`,
      userA: `user-a-${suffix}`,
      userB: `user-b-${suffix}`,
    };
    let postA = '';
    let postB = '';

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
        await prisma.ingredient.create({
          data: {
            brandId,
            id: ids[`media${side}`],
            organizationId,
            userId,
          },
        });
        await prisma.tag.create({
          data: {
            id: ids[`tag${side}`],
            label: `tag-${side}`,
            organizationId,
            userId,
          },
        });
        await prisma.persona.create({
          data: {
            brandId,
            id: ids[`persona${side}`],
            label: `persona-${side}`,
            organizationId,
            userId,
          },
        });
        await prisma.article.create({
          data: {
            id: ids[`article${side}`],
            label: `article-${side}`,
            organizationId,
            userId,
          },
        });
      }
      await prisma.tag.create({
        data: { id: ids.globalTag, label: `global-${suffix}` },
      });
      postA = (
        await service.create({
          brandId: ids.brandA,
          category: PostCategory.IMAGE,
          description: 'Post of organization A',
          ingredients: [ids.mediaA],
          label: 'A',
          organizationId: ids.orgA,
          userId: ids.userA,
        })
      ).id;
      postB = (
        await service.create({
          brandId: ids.brandB,
          category: PostCategory.IMAGE,
          description: 'Post of organization B',
          ingredients: [ids.mediaB],
          label: 'B',
          organizationId: ids.orgB,
          userId: ids.userB,
        })
      ).id;
    });
    afterAll(async () => {
      await prisma.$disconnect();
    });

    const linkedMedia = async (postId: string): Promise<string[]> =>
      (
        await prisma.postIngredient.findMany({
          select: { ingredientId: true },
          where: { postId },
        })
      ).map((link) => link.ingredientId);

    it('refuses media of another organization on an update and keeps the stored links', async () => {
      await expect(
        service.patch(postA, { ingredients: [ids.mediaB] }),
      ).rejects.toThrow(/does not belong to your organization/);
      await expect(
        service.patch(postA, { ingredients: [ids.mediaA, ids.mediaB] }),
      ).rejects.toThrow(/does not belong to your organization/);

      expect(await linkedMedia(postA)).toEqual([ids.mediaA]);
    });

    it('keeps accepting its own organization media on an update', async () => {
      await service.patch(postA, { ingredients: [ids.mediaA] });

      expect(await linkedMedia(postA)).toEqual([ids.mediaA]);
    });

    describe('media deleted from the Library after a post used it', () => {
      const media = `ing-deleted-${suffix}`;
      const group = `group-${suffix}`;
      let owner = '';
      const draft = (ingredients: string[]) =>
        service.create({
          brandId: ids.brandA,
          category: PostCategory.IMAGE,
          description: 'Uses deleted media',
          ingredients,
          label: 'Deleted media',
          organizationId: ids.orgA,
          userId: ids.userA,
        });
      const releases = Object.create(
        PostGroupPersistenceService.prototype,
      ) as PostGroupPersistenceService;
      const releaseCategory = (organizationId: string, groupId?: string) =>
        releases.resolveTargetCategory(
          prisma as never,
          organizationId,
          [{ assetId: media }] as never,
          groupId === undefined ? undefined : { groupId },
        );

      beforeAll(async () => {
        await prisma.ingredient.create({
          data: {
            brandId: ids.brandA,
            category: 'IMAGE',
            id: media,
            organizationId: ids.orgA,
            userId: ids.userA,
          },
        });
        owner = (await draft([media])).id;
        await prisma.post.update({
          data: { groupId: group },
          where: { id: owner },
        });
        await prisma.ingredient.update({
          data: { isDeleted: true },
          where: { id: media },
        });
      });

      it('can be saved again on the post that uses it', async () => {
        await service.patch(owner, { ingredients: [media, ids.mediaA] });

        expect((await linkedMedia(owner)).sort()).toEqual(
          [media, ids.mediaA].sort(),
        );
      });

      it('cannot be attached to a new post or to another post', async () => {
        await expect(draft([media])).rejects.toThrow(
          /does not belong to your organization/,
        );
        await expect(
          service.patch(postA, { ingredients: [media] }),
        ).rejects.toThrow(/does not belong to your organization/);
        await expect(
          service.patch(postB, { ingredients: [media] }),
        ).rejects.toThrow(/does not belong to your organization/);
      });

      it('stays on an edit of its own release and is refused everywhere else', async () => {
        await expect(releaseCategory(ids.orgA, group)).resolves.toBe(
          PostCategory.IMAGE,
        );
        await expect(releaseCategory(ids.orgA)).rejects.toThrow();
        await expect(
          releaseCategory(ids.orgA, `other-${suffix}`),
        ).rejects.toThrow();
        await expect(releaseCategory(ids.orgB, group)).rejects.toThrow();
      });
    });

    it('refuses a tag of another organization, and accepts its own and the global tags', async () => {
      await expect(service.patch(postA, { tags: [ids.tagB] })).rejects.toThrow(
        /does not belong to your organization/,
      );

      await service.patch(postA, { tags: [ids.tagA, ids.globalTag] });
      const stored = await prisma.post.findUniqueOrThrow({
        select: { tags: { select: { id: true } } },
        where: { id: postA },
      });
      expect(stored.tags.map((tag) => tag.id).sort()).toEqual(
        [ids.tagA, ids.globalTag].sort(),
      );
    });

    it('refuses a persona of another organization', async () => {
      await expect(
        service.patch(postA, { personaId: ids.personaB }),
      ).rejects.toThrow(/does not belong to your organization/);

      await service.patch(postA, { personaId: ids.personaA });
      const stored = await prisma.post.findUniqueOrThrow({
        select: { personaId: true },
        where: { id: postA },
      });
      expect(stored.personaId).toBe(ids.personaA);
    });

    it('refuses a parent post of another organization', async () => {
      await expect(service.patch(postA, { parentId: postB })).rejects.toThrow();

      const stored = await prisma.post.findUniqueOrThrow({
        select: { parentId: true },
        where: { id: postA },
      });
      expect(stored.parentId).toBeNull();
    });

    it('refuses to create a post that links media, tags or a persona of another organization', async () => {
      const base = {
        brandId: ids.brandA,
        category: PostCategory.IMAGE,
        description: 'Cross-organization create',
        ingredients: [] as string[],
        label: 'Cross',
        organizationId: ids.orgA,
        userId: ids.userA,
      };

      await expect(
        service.create({ ...base, ingredients: [ids.mediaB] }),
      ).rejects.toThrow(/does not belong to your organization/);
      await expect(
        service.create({ ...base, tags: [ids.tagB] }),
      ).rejects.toThrow(/does not belong to your organization/);
      await expect(
        service.create({ ...base, personaId: ids.personaB }),
      ).rejects.toThrow(/does not belong to your organization/);
    });

    it('has the database refuse a link to media of another organization', async () => {
      await expect(
        prisma.postIngredient.create({
          data: {
            ingredientId: ids.mediaB,
            organizationId: ids.orgA,
            position: 5,
            postId: postA,
          },
        }),
      ).rejects.toThrow();
      expect(await linkedMedia(postA)).toEqual([ids.mediaA]);
    });

    it('has the database refuse a link stamped with an organization the post is not in', async () => {
      await expect(
        prisma.postIngredient.create({
          data: {
            ingredientId: ids.mediaB,
            organizationId: ids.orgB,
            position: 5,
            postId: postA,
          },
        }),
      ).rejects.toThrow();
      expect(await linkedMedia(postA)).toEqual([ids.mediaA]);
    });

    it('has the database refuse a persona or article of another organization on a post', async () => {
      await expect(
        prisma.post.update({
          data: { personaId: ids.personaB },
          where: { id: postA },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.post.update({
          data: { entityArticleId: ids.articleB },
          where: { id: postA },
        }),
      ).rejects.toThrow();

      await prisma.post.update({
        data: { entityArticleId: ids.articleA, personaId: ids.personaA },
        where: { id: postA },
      });
      const stored = await prisma.post.findUniqueOrThrow({
        select: { entityArticleId: true, personaId: true },
        where: { id: postA },
      });
      expect(stored).toEqual({
        entityArticleId: ids.articleA,
        personaId: ids.personaA,
      });
    });

    it('has the database refuse a reference or unlock row stamped with an organization its persona or article is not in', async () => {
      await expect(
        prisma.personaReference.create({
          data: {
            ingredientId: ids.mediaA,
            organizationId: ids.orgA,
            personaId: ids.personaB,
            position: 0,
          },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.articleAnalytics.create({
          data: {
            articleId: ids.articleB,
            date: new Date(),
            organizationId: ids.orgA,
            userId: ids.userA,
          },
        }),
      ).rejects.toThrow();
    });

    it('lets a brand relocation move a post, its media and their links in one transaction', async () => {
      const move = {
        brand: `brand-move-${suffix}`,
        media: `ing-move-${suffix}`,
      };
      await prisma.brand.create({
        data: {
          id: move.brand,
          label: move.brand,
          organizationId: ids.orgA,
          slug: move.brand,
          userId: ids.userA,
        },
      });
      await prisma.ingredient.create({
        data: {
          brandId: move.brand,
          id: move.media,
          organizationId: ids.orgA,
          userId: ids.userA,
        },
      });
      const moved = await service.create({
        brandId: move.brand,
        category: PostCategory.IMAGE,
        description: 'Post that changes organization',
        ingredients: [move.media],
        label: 'Moved',
        organizationId: ids.orgA,
        userId: ids.userA,
      });

      // The relocation rewrites every parent, then the checks run at commit.
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET CONSTRAINTS ALL DEFERRED`;
        await tx.post.update({
          data: { organizationId: ids.orgB },
          where: { id: moved.id },
        });
        await tx.ingredient.update({
          data: { organizationId: ids.orgB },
          where: { id: move.media },
        });
      });

      const links = await prisma.postIngredient.findMany({
        select: { ingredientId: true, organizationId: true },
        where: { postId: moved.id },
      });
      expect(links).toEqual([
        { ingredientId: move.media, organizationId: ids.orgB },
      ]);
    });

    it('refuses a relocation that would leave a post linked to media it did not take along', async () => {
      const stay = `ing-stay-${suffix}`;
      await prisma.ingredient.create({
        data: {
          brandId: ids.brandA,
          id: stay,
          organizationId: ids.orgA,
          userId: ids.userA,
        },
      });
      const leaving = await service.create({
        brandId: ids.brandA,
        category: PostCategory.IMAGE,
        description: 'Post that leaves its media behind',
        ingredients: [stay],
        label: 'Leaving',
        organizationId: ids.orgA,
        userId: ids.userA,
      });

      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SET CONSTRAINTS ALL DEFERRED`;
          await tx.post.update({
            data: { organizationId: ids.orgB },
            where: { id: leaving.id },
          });
        }),
      ).rejects.toThrow();

      const stored = await prisma.post.findUniqueOrThrow({
        select: { organizationId: true },
        where: { id: leaving.id },
      });
      expect(stored.organizationId).toBe(ids.orgA);
    });
  },
);
