import { randomUUID } from 'node:crypto';
import { retireSourceDraft } from '@api/collections/post-groups/services/post-group-source-draft.util';
import { TargetExecutionState } from '@genfeedai/contracts';
import { type Prisma, PrismaClient } from '@genfeedai/prisma';
import { BadRequestException } from '@nestjs/common';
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
    throw new Error('Source draft proof needs a disposable local database');
  }
}

/**
 * A release made from a saved draft retires that draft and nothing else.
 * Asserts which saved rows change, not which filter was sent (#12409).
 */
describe.skipIf(!connectionString)(
  'retiring the source draft of a release on real PostgreSQL',
  () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    });
    const suffix = randomUUID();
    const id = (name: string): string => `${name}-${suffix}`;
    const userId = id('user');
    const organizationId = id('org');
    const otherOrganizationId = id('other-org');
    const brandId = id('brand');
    const otherBrandId = id('other-brand');
    const otherOrganizationBrandId = id('other-org-brand');
    const parentId = id('parent');
    const past = new Date('2026-07-01T00:00:00.000Z');

    const createDraft = async (
      overrides: Partial<Prisma.PostUncheckedCreateInput> = {},
    ): Promise<string> => {
      const post = await prisma.post.create({
        data: {
          brandId,
          description: 'Saved draft',
          organizationId,
          status: 'draft',
          targetExecutionState: TargetExecutionState.DRAFT,
          userId,
          ...overrides,
        },
      });
      return post.id;
    };

    const savedPosts = () =>
      prisma.post.findMany({ orderBy: { id: 'asc' }, where: { userId } });

    const retire = (draftPostId: string, brand: string | null = brandId) =>
      prisma.$transaction((tx) =>
        retireSourceDraft(tx, organizationId, brand, draftPostId),
      );

    beforeAll(async () => {
      await prisma.user.create({ data: { handle: userId, id: userId } });
      for (const organization of [organizationId, otherOrganizationId]) {
        await prisma.organization.create({
          data: {
            id: organization,
            label: organization,
            slug: organization,
            userId,
          },
        });
      }
      for (const [brand, organization] of [
        [brandId, organizationId],
        [otherBrandId, organizationId],
        [otherOrganizationBrandId, otherOrganizationId],
      ]) {
        await prisma.brand.create({
          data: {
            id: brand,
            label: brand,
            organizationId: organization,
            slug: brand,
            userId,
          },
        });
      }
      await createDraft({ id: parentId });
    });

    afterAll(async () => {
      await prisma.$disconnect();
    });

    it('retires exactly the draft the release replaces', async () => {
      const draftId = await createDraft();
      await createDraft({ description: 'Another saved draft' });
      const before = await savedPosts();

      await retire(draftId);

      const after = await savedPosts();
      expect(after.find((post) => post.id === draftId)?.isDeleted).toBe(true);
      expect(after.filter((post) => post.id !== draftId)).toEqual(
        before.filter((post) => post.id !== draftId),
      );
    });

    it.each<[string, Partial<Prisma.PostUncheckedCreateInput>]>([
      [
        'scheduled',
        {
          scheduledDate: new Date('2027-07-01T00:00:00.000Z'),
          targetExecutionState: TargetExecutionState.SCHEDULED,
        },
      ],
      [
        'published',
        {
          publishedAt: past,
          status: 'public',
          targetExecutionState: TargetExecutionState.PUBLISHED,
        },
      ],
      ['published once and reset to draft', { publishedAt: past }],
      ['past the draft status', { status: 'scheduled' }],
      ['a reply in a thread', { parentId }],
      ['owned by another release', { groupId: id('group') }],
      ['in another brand', { brandId: otherBrandId }],
      [
        'in another organization',
        {
          brandId: otherOrganizationBrandId,
          organizationId: otherOrganizationId,
        },
      ],
      ['already deleted', { isDeleted: true }],
    ])('refuses and keeps a post that is %s', async (_state, overrides) => {
      const postId = await createDraft(overrides);
      const before = await savedPosts();

      await expect(retire(postId)).rejects.toThrow(BadRequestException);

      expect(await savedPosts()).toEqual(before);
    });

    it('stays inside the organization when the release has no brand', async () => {
      const ownDraftId = await createDraft({ brandId: otherBrandId });
      const foreignDraftId = await createDraft({
        brandId: otherOrganizationBrandId,
        organizationId: otherOrganizationId,
      });

      await retire(ownDraftId, null);
      await expect(retire(foreignDraftId, null)).rejects.toThrow(
        BadRequestException,
      );

      const saved = await savedPosts();
      expect(saved.find((post) => post.id === ownDraftId)?.isDeleted).toBe(
        true,
      );
      expect(saved.find((post) => post.id === foreignDraftId)?.isDeleted).toBe(
        false,
      );
    });

    it('saves no release when its source draft is refused', async () => {
      const scheduledId = await createDraft({
        targetExecutionState: TargetExecutionState.SCHEDULED,
      });

      await expect(
        prisma.$transaction(async (tx) => {
          await tx.postGroup.create({
            data: {
              baseContent: 'Copy',
              brandId,
              organizationId,
              ownerId: userId,
              title: 'Copy',
            },
          });
          await retireSourceDraft(tx, organizationId, brandId, scheduledId);
        }),
      ).rejects.toThrow(BadRequestException);

      expect(await prisma.postGroup.count({ where: { organizationId } })).toBe(
        0,
      );
    });
  },
);
