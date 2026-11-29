import { randomUUID } from 'node:crypto';
import { PostsService } from '@api/collections/posts/services/posts.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { PostCategory } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/test/i.test(url.pathname)
  ) {
    throw new Error(
      'Post id ownership proof needs a disposable local database',
    );
  }
}

describe.skipIf(!connectionString)(
  'a post write refuses every id of another organization',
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
      prisma as unknown as PrismaService,
      logger as never,
      { completeMissions: vi.fn().mockResolvedValue([]) } as never,
    );
    const suffix = randomUUID();
    const id = (name: string): string => `${name}-${suffix}`;
    const sides = ['A', 'B'] as const;
    let postA = '';
    let postB = '';

    beforeAll(async () => {
      for (const side of sides) {
        const userId = id(`user-${side}`);
        const organizationId = id(`org-${side}`);
        const brandId = id(`brand-${side}`);
        await prisma.user.create({ data: { handle: userId, id: userId } });
        await prisma.organization.create({
          data: {
            id: organizationId,
            label: side,
            slug: organizationId,
            userId,
          },
        });
        await prisma.brand.create({
          data: {
            id: brandId,
            label: side,
            organizationId,
            slug: brandId,
            userId,
          },
        });
        await prisma.credential.create({
          data: {
            brandId,
            id: id(`credential-${side}`),
            organizationId,
            platform: 'TWITTER',
            userId,
          },
        });
        await prisma.campaign.create({
          data: {
            brandId,
            id: id(`campaign-${side}`),
            name: side,
            organizationId,
            userId,
          },
        });
        await prisma.contentRun.create({
          data: { id: id(`run-${side}`), organizationId },
        });
        await prisma.ingredient.create({
          data: { brandId, id: id(`media-${side}`), organizationId, userId },
        });
        await prisma.tag.create({
          data: {
            id: id(`tag-${side}`),
            label: `tag-${side}`,
            organizationId,
            userId,
          },
        });
        await prisma.persona.create({
          data: {
            brandId,
            id: id(`persona-${side}`),
            label: `persona-${side}`,
            organizationId,
            userId,
          },
        });
      }
      postA = (
        await service.create({
          brandId: id('brand-A'),
          category: PostCategory.IMAGE,
          description: 'Post of organization A',
          ingredients: [],
          label: 'A',
          organizationId: id('org-A'),
          userId: id('user-A'),
        })
      ).id;
      postB = (
        await service.create({
          brandId: id('brand-B'),
          category: PostCategory.IMAGE,
          description: 'Post of organization B',
          ingredients: [],
          label: 'B',
          organizationId: id('org-B'),
          userId: id('user-B'),
        })
      ).id;
    });
    afterAll(async () => {
      await prisma.$disconnect();
    });

    // Every id field a post write takes, set to a record of organization B.
    const foreign: Record<string, unknown> = {
      brandId: id('brand-B'),
      campaignId: id('campaign-B'),
      contentRunId: id('run-B'),
      credentialId: id('credential-B'),
      ingredients: [id('media-B')],
      get parentId() {
        return postB;
      },
      personaId: id('persona-B'),
      tags: [id('tag-B')],
    };

    it.each(Object.keys(foreign))(
      'refuses %s of another organization on create and stores nothing',
      async (field) => {
        const label = `create ${field} ${suffix}`;
        await expect(
          service.create({
            brandId: id('brand-A'),
            category: PostCategory.IMAGE,
            description: label,
            label,
            organizationId: id('org-A'),
            userId: id('user-A'),
            [field]: foreign[field],
          } as never),
        ).rejects.toThrow();
        expect(await prisma.post.count({ where: { label } })).toBe(0);
      },
    );

    it.each(Object.keys(foreign))(
      'refuses %s of another organization on update and changes nothing',
      async (field) => {
        const read = () =>
          prisma.post.findUniqueOrThrow({
            include: { ingredientLinks: true, tags: true },
            where: { id: postA },
          });
        const before = await read();
        await expect(
          service.patch(postA, { [field]: foreign[field] } as never),
        ).rejects.toThrow();
        expect(await read()).toEqual(before);
      },
    );
  },
);
