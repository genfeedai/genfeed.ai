import { randomUUID } from 'node:crypto';
import { recordExternalPublicationWrite } from '@api/collections/posts/services/post-publication-capture.write';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { PostVisibility, TargetExecutionState } from '@genfeedai/contracts';
import { projectLegacyPostStatus } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type { ExtensionPublicationCaptureInput } from '@genfeedai/contracts/interfaces/content/extension-publication.interface';
import {
  CredentialPlatform,
  PostCategory,
  PrismaClient,
} from '@genfeedai/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
// Provisioning and all migrations belong to the explicitly leased verification setup, never this spec.
const connectionString = process.env.PUBLICATION_CAPTURE_TEST_DATABASE_URL;
if (connectionString !== undefined) {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error(
      'PUBLICATION_CAPTURE_TEST_DATABASE_URL must name a disposable local database.',
    );
  }
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    !url.pathname.startsWith('/genfeed_4347_disposable')
  )
    throw new Error(
      'PUBLICATION_CAPTURE_TEST_DATABASE_URL must name a disposable local database.',
    );
}

describe.skipIf(!connectionString)(
  'a tracked X reply is recorded under its thread on real PostgreSQL',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    function db() {
      if (!prisma)
        throw new Error('Explicit disposable capture database is required.');
      return prisma;
    }
    const userId = randomUUID();
    const organizationId = randomUUID();
    const brandId = randomUUID();
    const otherOrganizationId = randomUUID();
    const otherBrandId = randomUUID();
    const scope = { brandId, organizationId, userId };
    const otherScope = {
      brandId: otherBrandId,
      organizationId: otherOrganizationId,
      userId,
    };

    function capture(
      tweetId: string,
      brand: string,
      minute: number,
    ): ExtensionPublicationCaptureInput {
      return {
        brandId: brand,
        description: `tweet ${tweetId}`,
        platform: 'twitter',
        publicationDate: new Date(
          Date.UTC(2026, 9, 27, 13, minute),
        ).toISOString(),
        publicationKind: 'post',
        url: `https://x.com/genfeedai/status/${tweetId}`,
      };
    }
    async function track(
      tweetId: string,
      minute: number,
      thread?: {
        conversationExternalId?: string;
        repliedToExternalId?: string;
      },
      tenant = scope,
    ) {
      return recordExternalPublicationWrite(
        db() as unknown as PrismaService,
        capture(tweetId, tenant.brandId, minute),
        tenant,
        { origin: 'link', ...(thread ? { thread } : {}) },
      );
    }
    /** The extension and agent path: it reports no conversation ids. */
    async function captureFromExtension(tweetId: string, minute: number) {
      return recordExternalPublicationWrite(
        db() as unknown as PrismaService,
        capture(tweetId, brandId, minute),
        scope,
      );
    }
    async function parentOf(postId: string) {
      const row = await db().post.findUniqueOrThrow({
        select: { order: true, parentId: true },
        where: { id: postId },
      });
      return row;
    }

    beforeAll(async () => {
      await db().user.create({
        data: { id: userId, handle: `thread-${userId}` },
      });
      for (const [org, brand] of [
        [organizationId, brandId],
        [otherOrganizationId, otherBrandId],
      ]) {
        await db().organization.create({
          data: { id: org, label: 'Thread fixture', slug: `t-${org}`, userId },
        });
        await db().brand.create({
          data: {
            id: brand,
            label: 'Thread fixture',
            organizationId: org,
            slug: `t-${brand}`,
            userId,
          },
        });
        await db().credential.create({
          data: {
            brandId: brand,
            id: randomUUID(),
            isConnected: true,
            organizationId: org,
            platform: CredentialPlatform.TWITTER,
            userId,
          },
        });
      }
    });
    afterAll(async () => {
      await prisma?.$disconnect();
    });

    it('puts a reply under the post it answers, and a reply of a reply under the root', async () => {
      const head = await track('1001', 0);
      const first = await track('1002', 1, { repliedToExternalId: '1001' });
      const second = await track('1003', 2, {
        conversationExternalId: '1001',
        repliedToExternalId: '1002',
      });

      expect(await parentOf(head.postId)).toMatchObject({ parentId: null });
      expect(await parentOf(first.postId)).toEqual({
        order: 1,
        parentId: head.postId,
      });
      expect(await parentOf(second.postId)).toEqual({
        order: 2,
        parentId: head.postId,
      });
    });

    it('falls back to the conversation head for a reply to someone else', async () => {
      const head = await track('2001', 0);
      const reply = await track('2003', 5, {
        conversationExternalId: '2001',
        repliedToExternalId: '2002-not-ours',
      });

      expect(await parentOf(reply.postId)).toMatchObject({
        parentId: head.postId,
      });
    });

    it('moves replies tracked first under their head once it is tracked', async () => {
      const second = await track('3003', 2, {
        conversationExternalId: '3001',
        repliedToExternalId: '3002',
      });
      const first = await track('3002', 1, {
        conversationExternalId: '3001',
        repliedToExternalId: '3001',
      });
      // Until the head is tracked the first reply is a root of its own.
      expect(await parentOf(first.postId)).toMatchObject({ parentId: null });
      expect(await parentOf(second.postId)).toMatchObject({
        parentId: first.postId,
      });

      const head = await track('3001', 0);

      expect(await parentOf(first.postId)).toMatchObject({
        parentId: head.postId,
      });
      expect(await parentOf(second.postId)).toMatchObject({
        parentId: head.postId,
      });
    });

    it('repairs a post tracked before its thread was known when its link is tracked again', async () => {
      const head = await track('4001', 0);
      const reply = await track('4002', 1);
      expect(await parentOf(reply.postId)).toMatchObject({ parentId: null });

      const again = await track('4002', 1, { repliedToExternalId: '4001' });

      expect(again).toMatchObject({ created: false, postId: reply.postId });
      expect(await parentOf(reply.postId)).toMatchObject({
        parentId: head.postId,
      });
    });

    it('remembers the thread of a reply re-tracked before its head, and moves it under the head once that is tracked', async () => {
      const reply = await track('8002', 1);
      const again = await track('8002', 1, {
        conversationExternalId: '8001',
        repliedToExternalId: '8001',
      });
      expect(again).toMatchObject({ created: false, postId: reply.postId });
      expect(await parentOf(reply.postId)).toMatchObject({ parentId: null });

      const head = await track('8001', 0);

      expect(await parentOf(reply.postId)).toEqual({
        order: 1,
        parentId: head.postId,
      });
    });

    it('keeps the first thread position when the same reply is tracked again', async () => {
      const reply = await track('8102', 1, { repliedToExternalId: '8101' });
      await track('8102', 1, { conversationExternalId: '8101' });

      const head = await track('8101', 0);

      expect(await parentOf(reply.postId)).toMatchObject({
        parentId: head.postId,
      });
    });

    it('records a reply reported by the extension, then files it under its head when its link is tracked', async () => {
      const head = await track('9001', 0);
      const reply = await captureFromExtension('9002', 1);
      expect(reply.created).toBe(true);
      expect(await parentOf(reply.postId)).toMatchObject({ parentId: null });

      const tracked = await track('9002', 1, { repliedToExternalId: '9001' });

      expect(tracked).toMatchObject({ created: false, postId: reply.postId });
      expect(await parentOf(reply.postId)).toMatchObject({
        parentId: head.postId,
      });
    });

    it('adopts a reply reported by the extension once its head is tracked', async () => {
      const reply = await captureFromExtension('9102', 1);
      await track('9102', 1, {
        conversationExternalId: '9101',
        repliedToExternalId: '9101',
      });

      const head = await track('9101', 0);

      expect(await parentOf(reply.postId)).toMatchObject({
        parentId: head.postId,
      });
    });

    it('never gives a post without a capture record a partial one', async () => {
      const native = await db().post.create({
        data: {
          brandId,
          category: PostCategory.TEXT,
          description: 'published by Genfeed',
          externalId: '9202',
          isDeleted: false,
          organizationId,
          platform: 'twitter',
          publishedAt: new Date(Date.UTC(2026, 9, 27, 13, 1)),
          status: projectLegacyPostStatus(
            TargetExecutionState.PUBLISHED,
            PostVisibility.PUBLIC,
          ),
          targetExecutionState: TargetExecutionState.PUBLISHED,
          url: 'https://x.com/genfeedai/status/9202',
          userId,
        },
      });

      await track('9202', 1, { repliedToExternalId: '9201' });

      const row = await db().post.findUniqueOrThrow({
        select: { targetSettings: true },
        where: { id: native.id },
      });
      expect(row.targetSettings).toEqual({});
    });

    it('keeps one level: a reply tracked under a reply joins that reply’s root', async () => {
      const head = await track('5001', 0);
      const first = await track('5002', 1, { repliedToExternalId: '5001' });
      const nested = await track('5003', 2, { repliedToExternalId: '5002' });

      expect(await parentOf(first.postId)).toMatchObject({
        parentId: head.postId,
      });
      expect(await parentOf(nested.postId)).toMatchObject({
        parentId: head.postId,
      });
    });

    it('never links across organizations', async () => {
      await track('6001', 0, undefined, otherScope);
      const reply = await track('6002', 1, { repliedToExternalId: '6001' });

      expect(await parentOf(reply.postId)).toMatchObject({ parentId: null });
    });

    it('leaves a reply without a recorded thread standing alone', async () => {
      const reply = await track('7002', 1, {
        conversationExternalId: '7001',
        repliedToExternalId: '7001',
      });

      expect(await parentOf(reply.postId)).toMatchObject({ parentId: null });
    });
  },
);
