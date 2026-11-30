import { randomUUID } from 'node:crypto';
import { recordExternalPublicationWrite } from '@api/collections/posts/services/post-publication-capture.write';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { ExtensionPublicationCaptureInput } from '@genfeedai/contracts/interfaces/content/extension-publication.interface';
import { CredentialPlatform, PrismaClient } from '@genfeedai/prisma';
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
