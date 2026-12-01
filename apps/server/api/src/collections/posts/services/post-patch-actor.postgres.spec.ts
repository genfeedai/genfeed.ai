import { randomUUID } from 'node:crypto';
import { AgentArtifactReferenceService } from '@api/agent-artifacts/agent-artifact-reference.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { PublishApprovalsService } from '@api/publish-approvals/publish-approvals.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  MemberRole,
  PostCategory,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { createMediaUrlExtension } from '@libs/prisma/media-url.extension';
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
    throw new Error('Post patch actor proof needs a disposable local database');
  }
}

/**
 * An edit that schedules a post is approved by the signed-in editor, not by the
 * post's author (#11707). The proof runs the real `PostsService.patch` and the
 * real `PublishApprovalsService` against a database and reads the recorded
 * actor back from the approval row.
 */
describe.skipIf(!connectionString)(
  'a post edit that schedules records the editor as the approving actor',
  () => {
    // The artifact pin reads media URLs, which the app derives with this extension.
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    }).$extends(createMediaUrlExtension({ cdnUrl: 'http://127.0.0.1' }));
    const logger = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };
    const asPrisma = prisma as unknown as PrismaService;
    const approvals = new PublishApprovalsService(
      asPrisma as never,
      new AgentArtifactReferenceService(asPrisma as never, logger as never),
      logger as never,
    );
    const service = new PostsService(
      asPrisma,
      logger as never,
      { completeMissions: vi.fn().mockResolvedValue([]) } as never,
      undefined,
      undefined,
      approvals as never,
    );
    const suffix = randomUUID();
    const id = (name: string): string => `${name}-${suffix}`;
    const organizationId = id('org');
    const brandId = id('brand');
    const author = id('author');
    const editor = id('editor');
    const scheduledDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    beforeAll(async () => {
      for (const userId of [author, editor]) {
        await prisma.user.create({ data: { handle: userId, id: userId } });
      }
      await prisma.organization.create({
        data: {
          id: organizationId,
          label: organizationId,
          slug: organizationId,
          userId: author,
        },
      });
      await prisma.brand.create({
        data: {
          id: brandId,
          label: brandId,
          organizationId,
          slug: brandId,
          userId: author,
        },
      });
      const role = await prisma.role.upsert({
        create: { key: MemberRole.CREATOR, label: MemberRole.CREATOR },
        update: {},
        where: { key: MemberRole.CREATOR },
      });
      await prisma.member.create({
        data: {
          brands: { connect: [{ id: brandId }] },
          currentBrandId: brandId,
          organizationId,
          roleId: role.id,
          roleKey: MemberRole.CREATOR,
          userId: editor,
        },
      });
      await prisma.credential.create({
        data: {
          brandId,
          id: id('credential'),
          organizationId,
          platform: 'TWITTER',
          userId: author,
        },
      });
    });
    afterAll(async () => {
      await prisma.$disconnect();
    });

    async function createDraft(): Promise<string> {
      const draft = await service.create({
        brandId,
        category: PostCategory.TEXT,
        description: 'A draft written by the author',
        ingredients: [],
        label: `draft ${randomUUID()}`,
        organizationId,
        userId: author,
      });
      await prisma.post.update({
        data: {
          credentialId: id('credential'),
          platform: 'twitter',
          timezone: 'UTC',
        },
        where: { id: draft.id },
      });
      return draft.id;
    }

    const approvalsOf = (postId: string) =>
      prisma.publishApproval.findMany({ where: { organizationId, postId } });

    it('records the editor, not the author, on the approval an edit mints', async () => {
      const postId = await createDraft();
      expect(await approvalsOf(postId)).toHaveLength(0);

      await service.patch(
        postId,
        {
          scheduledDate,
          targetExecutionState: TargetExecutionState.SCHEDULED,
          timezone: 'UTC',
        },
        [],
        undefined,
        editor,
      );

      const rows = await approvalsOf(postId);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.actorUserId).toBe(editor);
      expect(rows[0]?.actorUserId).not.toBe(author);
    });

    it('falls back to the post author when no editor is given', async () => {
      const postId = await createDraft();

      await service.patch(
        postId,
        {
          scheduledDate,
          targetExecutionState: TargetExecutionState.SCHEDULED,
          timezone: 'UTC',
        },
        [],
      );

      const rows = await approvalsOf(postId);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.actorUserId).toBe(author);
    });
  },
);
