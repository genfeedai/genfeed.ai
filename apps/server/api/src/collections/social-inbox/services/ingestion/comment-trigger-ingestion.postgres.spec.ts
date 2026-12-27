import { randomUUID } from 'node:crypto';
import { queueSocialCommentTrigger } from '@api/collections/social-inbox/services/ingestion/comment-trigger-ingestion';
import { ingestInboundSocialMessage } from '@api/collections/social-inbox/services/ingestion/inbound-message-ingestion';
import type { TriggerEvent } from '@api/collections/workflows/services/workflow-executor.types';
import { SocialConversationType } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { createBrandLimitExtension } from '@libs/prisma/brand-limit.extension';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

/** A disposable, migrated database, never DATABASE_URL. */
const connectionString = process.env.BRAND_DELETE_SAFETY_TEST_DATABASE_URL;

describe.skipIf(!connectionString)('comment triggers on PostgreSQL', () => {
  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  /** Like production: holds queries to the brands a limited key names. */
  const prisma = asPrismaService(client.$extends(createBrandLimitExtension()));
  const userId = randomUUID();
  const organizationId = randomUUID();
  const brandA = randomUUID();
  const brandB = randomUUID();
  /** Every comment workflow of the organization starts from this queue. */
  let started: TriggerEvent[];

  /** `author` comments where the account of `brandId` receives it. */
  async function receive(
    brandId: string,
    author: { externalId?: string; handle?: string },
  ) {
    const externalMessageId = randomUUID();
    await ingestInboundSocialMessage(
      {
        accountExternalId: `account-${brandId}`,
        body: 'an automatic reply',
        brandId,
        conversationType: SocialConversationType.COMMENT,
        createdAt: new Date(),
        externalConversationId: randomUUID(),
        externalMessageId,
        externalParentId: externalMessageId,
        organizationId,
        participantExternalId: author.externalId,
        participantHandle: author.handle,
        platform: 'twitter',
        userId,
      },
      {
        hasWorkflowQueue: () => true,
        prisma,
        queueCommentTrigger: (input, message, conversation) =>
          queueSocialCommentTrigger(input, message, conversation, {
            prisma,
            queueService: {
              queueTriggerEvent: async (event) => {
                started.push(event);
                return 'job';
              },
            },
          }),
        realtime: { emit: vi.fn() },
      },
    );
    return client.socialMessage.findFirstOrThrow({
      include: { conversation: true },
      where: { externalMessageId, organizationId },
    });
  }

  beforeAll(async () => {
    await client.user.create({
      data: { handle: `trigger-${userId}`, id: userId },
    });
    await client.organization.create({
      data: {
        id: organizationId,
        label: 'Triggers',
        slug: `t-${organizationId}`,
        userId,
      },
    });
    for (const brandId of [brandA, brandB]) {
      await client.brand.create({
        data: {
          id: brandId,
          label: 'Triggers',
          organizationId,
          slug: `t-${brandId}`,
          userId,
        },
      });
      await client.credential.create({
        data: {
          brandId,
          externalHandle: `handle-${brandId}`,
          externalId: `account-${brandId}`,
          isConnected: true,
          organizationId,
          platform: 'TWITTER',
          userId,
        },
      });
    }
  });
  beforeEach(() => {
    started = [];
  });
  afterAll(() => client.$disconnect());

  it('never lets two brands of one organization answer each other', async () => {
    const stored = [
      await receive(brandB, { externalId: `account-${brandA}` }),
      await receive(brandA, { externalId: `account-${brandB}` }),
      await receive(brandA, { handle: `@Handle-${brandB}` }),
    ];

    expect(started).toEqual([]);
    // A person still finds them in the inbox.
    for (const message of stored) {
      expect(message.direction).toBe('inbound');
      expect(message.conversation.unreadCount).toBe(1);
    }
  });

  it('knows the other brand when access is limited to one', async () => {
    await runWithBrandLimit([brandB], () =>
      receive(brandB, { externalId: `account-${brandA}` }),
    );

    expect(started).toEqual([]);
  });

  it('starts on a comment by anyone else', async () => {
    await receive(brandB, { externalId: 'customer', handle: 'customer' });

    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({
      data: { authorId: 'customer', brandId: brandB },
      type: 'commentTrigger',
    });
  });
});
