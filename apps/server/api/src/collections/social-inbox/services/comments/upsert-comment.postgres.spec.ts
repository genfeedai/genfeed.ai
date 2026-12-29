import { randomUUID } from 'node:crypto';
import { recordExternalPublicationWrite } from '@api/collections/posts/services/post-publication-capture.write';
import { readCollectedDetails } from '@api/collections/social-inbox/services/comments/comment-metadata.util';
import {
  releaseSyncedCopy,
  upsertComment,
} from '@api/collections/social-inbox/services/comments/upsert-comment';
import type { UpsertCommentInput } from '@api/collections/social-inbox/services/comments/upsert-comment.types';
import { ingestInboundSocialMessage } from '@api/collections/social-inbox/services/ingestion/inbound-message-ingestion';
import { markOutboundMessageSent } from '@api/collections/social-inbox/services/mark-outbound-message-sent.util';
import { SocialInboxQueryService } from '@api/collections/social-inbox/services/social-inbox-query.service';
import {
  dropCollectedSource,
  recordCollectedComment,
} from '@api/collections/source-posts/services/collected-comment.util';
import {
  SocialConversationType,
  SocialMessageDirection,
  SocialMessageOrigin,
} from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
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

describe.skipIf(!connectionString)('comment writers on PostgreSQL', () => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const userId = randomUUID();
  const organizationId = randomUUID();
  const brandId = randomUUID();
  const otherBrandId = randomUUID();
  const scope = { brandId, organizationId, userId };
  const logger = createMockLogger();
  const queueCommentTrigger = vi.fn().mockResolvedValue(undefined);
  const inbox = new SocialInboxQueryService(asPrismaService(prisma));
  let sourceId: string;
  let sequence = 0;
  /** X ids are digits; every test gets its own. */
  const nextId = () => `${Date.now()}${String(sequence++).padStart(4, '0')}`;

  function reply(
    externalMessageId: string,
    overrides: Partial<UpsertCommentInput> = {},
  ): UpsertCommentInput {
    return {
      body: 'good point',
      brandId,
      direction: SocialMessageDirection.OUTBOUND,
      externalMessageId,
      organizationId,
      origin: SocialMessageOrigin.REPLY_BOT,
      platform: 'twitter',
      publishedAt: new Date('2026-12-01T10:00:00Z'),
      ...overrides,
    } as UpsertCommentInput;
  }
  const rows = (externalMessageId: string) =>
    prisma.socialMessage.findMany({
      include: { conversation: true },
      where: { externalMessageId, isDeleted: false, organizationId },
    });
  async function row(externalMessageId: string) {
    const found = await rows(externalMessageId);
    expect(found).toHaveLength(1);
    return found[0];
  }
  function receive(
    externalMessageId: string,
    externalConversationId: string,
    brand = brandId,
  ) {
    return ingestInboundSocialMessage(
      {
        body: 'a question',
        brandId: brand,
        conversationType: SocialConversationType.COMMENT,
        createdAt: new Date(),
        externalConversationId,
        externalMessageId,
        externalParentId: externalMessageId,
        organizationId,
        participantExternalId: 'person',
        participantHandle: 'person',
        platform: 'twitter',
        userId,
      },
      {
        hasWorkflowQueue: () => true,
        isByOrganizationAccount: async () => false,
        prisma: asPrismaService(prisma),
        queueCommentTrigger,
        realtime: { emit: vi.fn() },
      },
    );
  }
  const post = (externalId: string) =>
    prisma.post.create({
      data: {
        brandId,
        category: 'TEXT',
        description: 'own post',
        externalId,
        organizationId,
        platform: 'twitter',
        userId,
      },
    });
  /** A send the platform has not confirmed yet. */
  const pendingSend = (conversationId: string) =>
    prisma.socialMessage.create({
      data: {
        body: 'good point',
        brandId,
        conversationId,
        direction: 'outbound',
        idempotencyKey: randomUUID(),
        organizationId,
        platform: 'twitter',
        status: 'pending',
      },
    });
  const sourcePost = (externalId: string) =>
    prisma.sourcePost.create({
      data: {
        brandId,
        contentType: 'tweet',
        externalId,
        kind: 'POST',
        organizationId,
        platform: 'twitter',
        sourceId,
      },
    });
  const collect = (
    externalId: string,
    raw: Record<string, unknown>,
    isOwnAccount = false,
  ) =>
    recordCollectedComment(prisma, logger, {
      brandId,
      isOwnAccount,
      organizationId,
      post: {
        authorHandle: 'author',
        authorId: 'author',
        contentType: 'tweet',
        externalId,
        platform: 'twitter',
        publishedAt: new Date('2026-12-01T10:00:00Z'),
        raw: { authorId: 'author', ...raw },
        text: 'collected reply',
      },
      sourceId: 'source',
    });

  beforeAll(async () => {
    await prisma.user.create({
      data: { handle: `comment-${userId}`, id: userId },
    });
    await prisma.organization.create({
      data: {
        id: organizationId,
        label: 'Comments',
        slug: `c-${organizationId}`,
        userId,
      },
    });
    for (const id of [brandId, otherBrandId])
      await prisma.brand.create({
        data: {
          id,
          label: 'Comments',
          organizationId,
          slug: `c-${id}`,
          userId,
        },
      });
    const source = await prisma.socialSource.create({
      data: {
        brandId,
        handle: 'author',
        organizationId,
        platform: 'twitter',
        userId,
      },
    });
    sourceId = source.id;
    await prisma.credential.create({
      data: {
        brandId,
        externalHandle: 'brand',
        externalId: 'brand-account',
        isConnected: true,
        organizationId,
        platform: 'TWITTER',
        userId,
      },
    });
  });
  beforeEach(() => vi.clearAllMocks());
  afterAll(() => prisma.$disconnect());

  describe('identity', () => {
    it('stores one row however often and however concurrently it is written', async () => {
      const id = nextId();
      const written = await Promise.all(
        Array.from({ length: 6 }, () => upsertComment(prisma, reply(id))),
      );
      const again = await upsertComment(prisma, reply(id));

      const stored = await row(id);
      expect(new Set(written.map((result) => result?.id))).toEqual(
        new Set([stored.id]),
      );
      expect(written.filter((result) => result?.isCreated)).toHaveLength(1);
      expect(again).toMatchObject({ id: stored.id, isCreated: false });
    });

    it('does not abort the caller’s transaction on a duplicate', async () => {
      const id = nextId();
      await prisma.$transaction(async (tx) => {
        await upsertComment(tx, reply(id));
        await upsertComment(tx, reply(id));
        await tx.brand.findFirst({ where: { id: brandId, organizationId } });
      });
      await row(id);
    });

    it('gives each brand of an organization its own row', async () => {
      const id = nextId();
      await upsertComment(prisma, reply(id));
      await upsertComment(
        prisma,
        reply(id, {
          brandId: otherBrandId,
          direction: SocialMessageDirection.OBSERVED,
          origin: SocialMessageOrigin.SYNC,
        }),
      );

      const stored = await rows(id);
      expect(
        Object.fromEntries(
          stored.map((item) => [item.brandId, item.direction]),
        ),
      ).toEqual({ [brandId]: 'outbound', [otherBrandId]: 'observed' });
      expect(new Set(stored.map((item) => item.conversationId)).size).toBe(2);
    });

    it('leaves a deleted comment deleted', async () => {
      const id = nextId();
      await upsertComment(prisma, reply(id));
      await prisma.socialMessage.updateMany({
        data: { isDeleted: true },
        where: { externalMessageId: id, organizationId },
      });

      expect(await upsertComment(prisma, reply(id))).toBeNull();
      expect(await rows(id)).toEqual([]);
    });
  });

  describe('a later writer that knows more', () => {
    it('turns an observed reply into the brand’s own, never back', async () => {
      const id = nextId();
      const observed = {
        direction: SocialMessageDirection.OBSERVED,
        origin: SocialMessageOrigin.SYNC,
      } as const;
      await upsertComment(prisma, reply(id, observed));
      expect(await row(id)).toMatchObject({ isInboxVisible: false });

      await upsertComment(prisma, reply(id));
      await upsertComment(prisma, reply(id, observed));

      expect(await row(id)).toMatchObject({
        direction: 'outbound',
        isInboxVisible: true,
        messageType: 'reply',
        origin: 'REPLY_BOT',
        status: 'sent',
      });
    });

    it('names the tool behind a reply a sync stored first', async () => {
      const id = nextId();
      await upsertComment(
        prisma,
        reply(id, { origin: SocialMessageOrigin.NATIVE }),
      );
      await upsertComment(
        prisma,
        reply(id, { origin: SocialMessageOrigin.EXTENSION }),
      );
      await upsertComment(
        prisma,
        reply(id, { origin: SocialMessageOrigin.NATIVE }),
      );

      expect(await row(id)).toMatchObject({ origin: 'EXTENSION' });
    });

    it('moves a reply under its thread once that is known', async () => {
      const [root, id] = [nextId(), nextId()];
      const parent = await sourcePost(root);
      await upsertComment(prisma, reply(id));
      expect((await row(id)).conversation.externalConversationId).toBe(id);

      await upsertComment(prisma, reply(id, { externalParentMessageId: root }));

      const stored = await row(id);
      expect(stored).toMatchObject({
        externalParentMessageId: root,
        sourcePostId: parent.id,
      });
      expect(stored.conversation.externalConversationId).toBe(root);
    });
  });

  describe('a later writer that fills the gaps', () => {
    it('adds the text and sender the first writer did not have', async () => {
      const id = nextId();
      await upsertComment(prisma, reply(id, { body: '' }));
      const sender = { externalId: 'me', handle: 'brand', name: 'Brand' };
      await upsertComment(prisma, reply(id, { sender }));
      await upsertComment(
        prisma,
        reply(id, { body: 'other', sender: { handle: 'other' } }),
      );

      expect(await row(id)).toMatchObject({
        body: 'good point',
        senderExternalId: 'me',
        senderHandle: 'brand',
        senderName: 'Brand',
      });
    });

    it('shows the text in the inbox once it is known', async () => {
      const [root, inboundId, id] = [nextId(), nextId(), nextId()];
      await receive(inboundId, root);
      const later = {
        externalParentMessageId: inboundId,
        publishedAt: new Date(Date.now() + 1000),
      };
      await upsertComment(prisma, reply(id, { ...later, body: '' }));
      await upsertComment(prisma, reply(id, { ...later, body: 'our answer' }));

      expect((await row(id)).conversation.latestMessageText).toBe('our answer');
    });

    it('links the parent comment when only the post was known', async () => {
      const [root, parentId, id] = [nextId(), nextId(), nextId()];
      const about = await sourcePost(root);
      const known = {
        conversationExternalId: root,
        externalParentMessageId: parentId,
      };
      await upsertComment(prisma, reply(id, known));
      expect(await row(id)).toMatchObject({
        parentMessageId: null,
        sourcePostId: about.id,
      });
      const parent = await receive(parentId, root);
      await upsertComment(prisma, reply(id, known));

      expect(await row(id)).toMatchObject({
        parentMessageId: parent.id,
        sourcePostId: about.id,
      });
    });

    it('moves a reply out of the thread named after its parent', async () => {
      const [root, parentId, id] = [nextId(), nextId(), nextId()];
      const sent = reply(id, {
        externalParentMessageId: parentId,
        publishedAt: new Date(Date.now() + 60_000),
      });
      await upsertComment(prisma, sent);
      const parent = await receive(parentId, root);
      await upsertComment(prisma, sent);

      const stored = await row(id);
      expect(stored.conversationId).toBe(parent.conversationId);
      expect(stored.conversation).toMatchObject({
        externalConversationId: root,
        latestMessageText: 'good point',
        unreadCount: 1,
      });
    });

    it('takes the answers under a reply along to its real thread', async () => {
      const [root, inboundId, id, answerId, deeperId] = Array.from(
        { length: 5 },
        nextId,
      );
      await receive(inboundId, root);
      await upsertComment(prisma, reply(id));
      await upsertComment(
        prisma,
        reply(answerId, { externalParentMessageId: id }),
      );
      await upsertComment(
        prisma,
        reply(deeperId, { externalParentMessageId: answerId }),
      );

      await upsertComment(
        prisma,
        reply(id, { externalParentMessageId: inboundId }),
      );

      const { conversationId } = await row(inboundId);
      for (const moved of [id, answerId, deeperId])
        expect((await row(moved)).conversationId).toBe(conversationId);
    });
  });

  describe('extension capture', () => {
    const capture = (externalId: string, parentId: string, handle = 'brand') =>
      recordExternalPublicationWrite(
        asPrismaService(prisma),
        {
          author: { handle },
          brandId,
          contextUrl: `https://x.com/someone/status/${parentId}`,
          description: 'my reply',
          externalId,
          platform: 'twitter',
          publicationDate: '2026-12-01T10:00:00.000Z',
          publicationKind: 'reply',
        },
        scope,
      );

    it('keeps a reply as an outbound comment under the collected post', async () => {
      const [parentId, id] = [nextId(), nextId()];
      const parent = await sourcePost(parentId);
      const first = await capture(id, parentId);
      const second = await capture(id, parentId);

      expect(second).toMatchObject({ created: false, postId: first.postId });
      expect(await row(id)).toMatchObject({
        direction: 'outbound',
        externalParentMessageId: parentId,
        origin: 'EXTENSION',
        sourcePostId: parent.id,
      });
    });

    it('still receives a comment wrongly reported as the brand’s reply', async () => {
      const [parentId, id] = [nextId(), nextId()];
      await capture(id, parentId, 'person');
      expect(await row(id)).toMatchObject({
        direction: 'observed',
        isInboxVisible: false,
        origin: 'EXTENSION',
      });
      await receive(id, parentId);

      const stored = await row(id);
      expect(stored).toMatchObject({
        direction: 'inbound',
        isInboxVisible: true,
        senderHandle: 'person',
      });
      expect(stored.conversation).toMatchObject({
        isInboxVisible: true,
        unreadCount: 1,
      });
      expect(queueCommentTrigger).toHaveBeenCalledTimes(1);
    });

    it('does not receive a reply a connected account wrote', async () => {
      const [parentId, id] = [nextId(), nextId()];
      await capture(id, parentId);
      await receive(id, parentId);

      expect(await row(id)).toMatchObject({ direction: 'outbound' });
      expect(queueCommentTrigger).not.toHaveBeenCalled();
    });

    it('keeps the brand’s own LinkedIn reply outbound when only the sync knows the author', async () => {
      // The page shows a profile name, the connection holds a bare id, and the
      // sync names the author by URN: the report alone matches no account.
      const comment = `urn:li:comment:(urn:li:activity:${nextId()},${nextId()})`;
      await upsertComment(
        prisma,
        reply(comment, {
          direction: SocialMessageDirection.OBSERVED,
          origin: SocialMessageOrigin.EXTENSION,
          platform: 'linkedin',
          sender: { handle: 'profile-name' },
        }),
      );
      const sync = (author: string, externalMessageId: string) =>
        ingestInboundSocialMessage(
          {
            accountExternalId: 'member-id',
            body: 'good point',
            brandId,
            conversationType: SocialConversationType.COMMENT,
            createdAt: new Date(),
            externalConversationId: externalMessageId,
            externalMessageId,
            externalParentId: externalMessageId,
            organizationId,
            participantExternalId: author,
            platform: 'linkedin',
            userId,
          },
          {
            hasWorkflowQueue: () => true,
            isByOrganizationAccount: async () => false,
            prisma: asPrismaService(prisma),
            queueCommentTrigger,
            realtime: { emit: vi.fn() },
          },
        );
      await sync('urn:li:person:member-id', comment);
      await sync('urn:li:person:member-id', comment);

      const stored = await row(comment);
      expect(stored).toMatchObject({ direction: 'outbound', status: 'sent' });
      expect(stored.conversation).toMatchObject({
        isInboxVisible: false,
        unreadCount: 0,
      });
      expect(queueCommentTrigger).not.toHaveBeenCalled();
    });

    it('keeps an own reply outbound when it is reported while the sync stores it', async () => {
      const id = nextId();
      let hasReported = false;
      // The report commits after the sync looked for it, before the sync writes.
      const racing = prisma.$extends({
        query: {
          socialMessage: {
            async create({ args, query }) {
              if (!hasReported) {
                hasReported = true;
                await upsertComment(
                  prisma,
                  reply(id, {
                    direction: SocialMessageDirection.OBSERVED,
                    origin: SocialMessageOrigin.EXTENSION,
                  }),
                );
              }
              return query(args);
            },
          },
        },
      });

      await ingestInboundSocialMessage(
        {
          accountExternalId: 'member-id',
          body: 'good point',
          brandId,
          conversationType: SocialConversationType.COMMENT,
          createdAt: new Date(),
          externalConversationId: id,
          externalMessageId: id,
          externalParentId: id,
          organizationId,
          participantExternalId: 'urn:li:person:member-id',
          platform: 'twitter',
          userId,
        },
        {
          hasWorkflowQueue: () => true,
          isByOrganizationAccount: async () => false,
          prisma: asPrismaService(racing),
          queueCommentTrigger,
          realtime: { emit: vi.fn() },
        },
      );

      expect(hasReported).toBe(true);
      const stored = await row(id);
      expect(stored.direction).toBe('outbound');
      expect(stored.conversation.unreadCount).toBe(0);
      expect(queueCommentTrigger).not.toHaveBeenCalled();
    });

    it('claims a reported reply once its account is connected', async () => {
      const [parentId, id] = [nextId(), nextId()];
      await capture(id, parentId, 'late');
      expect(await row(id)).toMatchObject({ direction: 'observed' });
      await prisma.credential.create({
        data: {
          brandId,
          externalHandle: 'late',
          externalId: `late-${id}`,
          isConnected: true,
          organizationId,
          platform: 'TWITTER',
          userId,
        },
      });
      await capture(id, parentId, 'late');

      expect(await row(id)).toMatchObject({
        direction: 'outbound',
        isInboxVisible: true,
      });
    });

    it('leaves a reply to the brand’s own X post as a post', async () => {
      const [parentId, id] = [nextId(), nextId()];
      await post(parentId);
      await capture(id, parentId);

      expect(await rows(id)).toEqual([]);
    });

    it('leaves every later segment of the brand’s own X thread as a post', async () => {
      const [first, second, third] = [nextId(), nextId(), nextId()];
      await post(first);
      await capture(second, first);
      await capture(third, second);

      expect(await rows(second)).toEqual([]);
      expect(await rows(third)).toEqual([]);
    });

    it('keeps a reply to someone’s post the brand tracks by its link', async () => {
      const [tracked, id] = [nextId(), nextId()];
      await recordExternalPublicationWrite(
        asPrismaService(prisma),
        {
          brandId,
          description: 'someone’s post',
          platform: 'twitter',
          publicationDate: '2026-12-01T10:00:00.000Z',
          publicationKind: 'post',
          url: `https://x.com/stranger/status/${tracked}`,
        },
        scope,
        { origin: 'link' },
      );
      await capture(id, tracked);

      expect(await row(id)).toMatchObject({
        direction: 'outbound',
        externalParentMessageId: tracked,
      });
    });

    it('links a comment on another platform to the post in its link', async () => {
      const own = await prisma.post.create({
        data: {
          brandId,
          category: 'TEXT',
          description: 'own video',
          externalId: 'vid-own',
          organizationId,
          platform: 'youtube',
          userId,
        },
      });
      await recordExternalPublicationWrite(
        asPrismaService(prisma),
        {
          brandId,
          description: 'pinned comment',
          platform: 'youtube',
          publicationDate: '2026-12-01T10:00:00.000Z',
          publicationKind: 'reply',
          url: 'https://www.youtube.com/watch?v=vid-own&lc=comment-1',
        },
        scope,
      );

      expect(await row('comment-1')).toMatchObject({
        direction: 'observed',
        postId: own.id,
      });
    });

    it('does not claim a pasted reply link no connected account wrote', async () => {
      const [parentId, id] = [nextId(), nextId()];
      await recordExternalPublicationWrite(
        asPrismaService(prisma),
        {
          brandId,
          description: 'someone’s reply',
          platform: 'twitter',
          publicationDate: '2026-12-01T10:00:00.000Z',
          publicationKind: 'post',
          url: `https://x.com/stranger/status/${id}`,
        },
        scope,
        { origin: 'link', thread: { repliedToExternalId: parentId } },
      );

      expect(await rows(id)).toEqual([]);
    });
  });

  describe('source sync', () => {
    it('observes a followed account’s reply outside the inbox, once', async () => {
      const [root, id] = [nextId(), nextId()];
      const raw = {
        conversationId: root,
        inReplyToId: 'someone',
        inReplyToPostId: root,
      };
      await collect(id, raw);
      await collect(id, raw);

      const stored = await row(id);
      expect(stored).toMatchObject({
        direction: 'observed',
        externalParentMessageId: root,
        isInboxVisible: false,
        origin: 'SYNC',
        workflowTriggerStatus: null,
      });
      expect(stored.conversation).toMatchObject({
        externalConversationId: root,
        inboundSequence: 0,
        isInboxVisible: false,
        unreadCount: 0,
      });
      expect(queueCommentTrigger).not.toHaveBeenCalled();
      const listed = await inbox.listConversations(scope, { limit: 100 });
      expect(listed.docs.map((doc) => doc.id)).not.toContain(
        stored.conversationId,
      );
      await expect(
        inbox.getConversation(scope, stored.conversationId),
      ).rejects.toThrow();
    });

    it('stores the brand’s own reply as sent on the platform', async () => {
      const id = nextId();
      await collect(id, { inReplyToId: 'someone' }, true);
      expect(await row(id)).toMatchObject({
        direction: 'outbound',
        origin: 'NATIVE',
      });
    });

    it('stores no comment for posts, thread segments and unknown items', async () => {
      const ids = [nextId(), nextId(), nextId()];
      await collect(ids[0], { inReplyToId: null });
      await collect(ids[1], { inReplyToId: 'author' });
      await collect(ids[2], {});
      for (const id of ids) expect(await rows(id)).toEqual([]);
      expect(logger.error).not.toHaveBeenCalled();
    });
  });

  describe('inbox sync', () => {
    it('receives an observed reply once, as a new unread message', async () => {
      const [root, id] = [nextId(), nextId()];
      await collect(id, {
        conversationId: root,
        inReplyToId: 'brand',
        inReplyToPostId: root,
      });
      await receive(id, root);
      await receive(id, root);

      const stored = await row(id);
      expect(stored).toMatchObject({
        direction: 'inbound',
        isInboxVisible: true,
      });
      expect(stored.conversation).toMatchObject({
        inboundSequence: 1,
        isInboxVisible: true,
        participantHandle: 'person',
        unreadCount: 1,
      });
    });

    it('keeps observed replies out of a thread that is in the inbox', async () => {
      const [root, inboundId, observedId] = [nextId(), nextId(), nextId()];
      await receive(inboundId, root);
      await collect(observedId, {
        conversationId: root,
        inReplyToId: 'someone',
        inReplyToPostId: root,
      });

      const stored = await row(observedId);
      expect(stored.conversation.unreadCount).toBe(1);
      const messages = await inbox.listMessages(scope, stored.conversationId);
      expect(messages.docs.map((doc) => doc.externalMessageId)).toEqual([
        inboundId,
      ]);
    });

    it('does not reopen or trigger on the brand’s own reply read back', async () => {
      const [root, inboundId, id] = [nextId(), nextId(), nextId()];
      await receive(inboundId, root);
      queueCommentTrigger.mockClear();
      const sent = await upsertComment(
        prisma,
        reply(id, { externalParentMessageId: inboundId }),
      );
      const received = await receive(id, root);

      expect(received.id).toBe(sent?.id);
      expect(queueCommentTrigger).not.toHaveBeenCalled();
      const parent = await row(inboundId);
      expect(await row(id)).toMatchObject({
        conversationId: parent.conversationId,
        direction: 'outbound',
        parentMessageId: parent.id,
      });
    });
  });

  it.each([SocialMessageOrigin.NATIVE, SocialMessageOrigin.EXTENSION])(
    'gives a confirmed send the id a %s copy took first',
    async (origin) => {
      const [id, answerId] = [nextId(), nextId()];
      const copy = await upsertComment(prisma, reply(id, { origin }));
      const answer = await upsertComment(
        prisma,
        reply(answerId, { externalParentMessageId: id }),
      );
      const pending = await prisma.socialMessage.create({
        data: {
          body: 'good point',
          brandId,
          conversationId: copy?.conversationId ?? '',
          direction: 'outbound',
          idempotencyKey: randomUUID(),
          organizationId,
          platform: 'twitter',
          status: 'pending',
        },
      });

      await prisma.$transaction(async (tx) => {
        await releaseSyncedCopy(
          tx,
          {
            brandId,
            externalMessageId: id,
            organizationId,
            platform: 'twitter',
          },
          pending.id,
        );
        await tx.socialMessage.updateMany({
          data: { externalMessageId: id, status: 'sent' },
          where: { id: pending.id, organizationId },
        });
      });

      expect((await row(id)).id).toBe(pending.id);
      expect(
        await prisma.socialMessage.findUnique({
          select: { parentMessageId: true },
          where: { id: answer?.id },
        }),
      ).toEqual({ parentMessageId: pending.id });
    },
  );

  it('takes the answers under a copy along to the thread of the send', async () => {
    const [root, inboundId, id, answerId] = Array.from({ length: 4 }, nextId);
    const inbound = await receive(inboundId, root);
    await upsertComment(
      prisma,
      reply(id, { origin: SocialMessageOrigin.NATIVE }),
    );
    await upsertComment(
      prisma,
      reply(answerId, { externalParentMessageId: id }),
    );
    const pending = await prisma.socialMessage.create({
      data: {
        body: 'good point',
        brandId,
        conversationId: inbound.conversationId,
        direction: 'outbound',
        idempotencyKey: randomUUID(),
        organizationId,
        platform: 'twitter',
        status: 'pending',
      },
    });

    await prisma.$transaction((tx) =>
      releaseSyncedCopy(
        tx,
        { brandId, externalMessageId: id, organizationId, platform: 'twitter' },
        pending.id,
      ),
    );

    expect(await row(answerId)).toMatchObject({
      conversationId: inbound.conversationId,
      parentMessageId: pending.id,
    });
  });

  it('keeps what only the copy knew when a send takes its id', async () => {
    const [parentId, id] = [nextId(), nextId()];
    const parent = await upsertComment(prisma, reply(parentId));
    const copy = await upsertComment(
      prisma,
      reply(id, {
        externalParentMessageId: parentId,
        origin: SocialMessageOrigin.EXTENSION,
        sender: { externalId: 'brand-account', handle: 'brand' },
      }),
    );
    const pending = await prisma.socialMessage.create({
      data: {
        body: 'good point',
        brandId,
        conversationId: copy?.conversationId ?? '',
        direction: 'outbound',
        idempotencyKey: randomUUID(),
        organizationId,
        platform: 'twitter',
        senderHandle: 'known already',
        status: 'pending',
      },
    });

    await prisma.$transaction((tx) =>
      releaseSyncedCopy(
        tx,
        { brandId, externalMessageId: id, organizationId, platform: 'twitter' },
        pending.id,
      ),
    );

    expect(
      await prisma.socialMessage.findUnique({ where: { id: pending.id } }),
    ).toMatchObject({
      externalParentMessageId: parentId,
      idempotencyKey: pending.idempotencyKey,
      parentMessageId: parent?.id,
      senderExternalId: 'brand-account',
      senderHandle: 'known already',
    });
  });

  it('leads everything a copy replaced, hidden or not, to the send that takes its id', async () => {
    const id = nextId();
    const copy = await upsertComment(
      prisma,
      reply(id, { origin: SocialMessageOrigin.NATIVE }),
    );
    const replacedByMessageId = copy?.id;
    const collected = await sourcePost(id);
    await prisma.sourcePost.update({
      data: { isDeleted: true, replacedAt: new Date(), replacedByMessageId },
      where: { id: collected.id, organizationId },
    });
    const captured = await post(id);
    await prisma.post.update({
      data: { replacedByMessageId },
      where: { id: captured.id, organizationId },
    });
    const pending = await pendingSend(copy?.conversationId ?? '');

    await prisma.$transaction((tx) =>
      releaseSyncedCopy(
        tx,
        { brandId, externalMessageId: id, organizationId, platform: 'twitter' },
        pending.id,
      ),
    );

    expect(
      await prisma.sourcePost.findUnique({ where: { id: collected.id } }),
    ).toMatchObject({ isDeleted: true, replacedByMessageId: pending.id });
    expect(
      await prisma.post.findUnique({ where: { id: captured.id } }),
    ).toMatchObject({ isDeleted: false, replacedByMessageId: pending.id });
  });

  describe('when two sources collect the same reply at once', () => {
    const from = (source: string) => ({
      collected: {
        collectedAt: new Date().toISOString(),
        contentType: 'tweet',
        sourceIds: [source],
      } as never,
    });
    const sourcesOf = async (id: string) =>
      readCollectedDetails(
        (await prisma.socialMessage.findUnique({ where: { id } }))?.metadata,
      )?.sourceIds;
    /** A client whose first change of a comment comes after `meanwhile`. */
    const overtaken = (meanwhile: () => Promise<unknown>) => {
      let hasRun = false;
      return asPrismaService(
        prisma.$extends({
          query: {
            socialMessage: {
              async updateMany({ args, query }) {
                if (!hasRun) {
                  hasRun = true;
                  await meanwhile();
                }
                return query(args);
              },
            },
          },
        }),
      );
    };

    it('keeps the reply in both feeds', async () => {
      const id = nextId();
      const stored = await upsertComment(prisma, reply(id, from('first')));

      await upsertComment(
        overtaken(() => upsertComment(prisma, reply(id, from('second')))),
        reply(id, from('third')),
      );

      expect(await sourcesOf(stored?.id ?? '')).toEqual([
        'first',
        'second',
        'third',
      ]);
    });

    it('takes along what a copy learned while its send was confirmed', async () => {
      const id = nextId();
      const native = { origin: SocialMessageOrigin.NATIVE };
      const copy = await upsertComment(
        prisma,
        reply(id, { ...native, ...from('first') }),
      );
      const pending = await pendingSend(copy?.conversationId ?? '');

      await releaseSyncedCopy(
        overtaken(() =>
          upsertComment(prisma, reply(id, { ...native, ...from('second') })),
        ),
        { brandId, externalMessageId: id, organizationId, platform: 'twitter' },
        pending.id,
      );

      expect(await sourcesOf(pending.id)).toEqual(['first', 'second']);
    });

    it('takes it out of one feed without undoing the other', async () => {
      const id = nextId();
      const stored = await upsertComment(prisma, reply(id, from('first')));

      await dropCollectedSource(
        overtaken(() => upsertComment(prisma, reply(id, from('second')))),
        scope,
        stored?.id ?? '',
        'first',
      );

      expect(await sourcesOf(stored?.id ?? '')).toEqual(['second']);
    });
  });

  it('keeps a long reply whole, also one an inbox sync had cut off', async () => {
    const [id, cutId, otherId] = [nextId(), nextId(), nextId()];
    const body = 'a long reply '.repeat(1_000).trim();
    await upsertComment(prisma, reply(id, { body }));
    expect((await row(id)).body).toBe(body);

    for (const [externalId, stored] of [
      [cutId, body.slice(0, 10_000)],
      [otherId, 'edited since'],
    ])
      await upsertComment(prisma, reply(externalId, { body: stored }));
    await upsertComment(prisma, reply(cutId, { body }));
    await upsertComment(prisma, reply(otherId, { body }));
    expect((await row(cutId)).body).toBe(body);
    expect((await row(otherId)).body).toBe('edited since');
  });

  it('returns the comment that took over while an older copy was updated', async () => {
    const id = nextId();
    const copy = await upsertComment(
      prisma,
      reply(id, { body: '', origin: SocialMessageOrigin.NATIVE }),
    );
    let winnerId = '';
    // A send retires the copy after this writer read it, before it writes.
    const racing = prisma.$extends({
      query: {
        socialMessage: {
          async updateMany({ args, query }) {
            if (!winnerId) {
              await prisma.socialMessage.updateMany({
                data: { externalMessageId: null, isDeleted: true },
                where: { id: copy?.id, organizationId },
              });
              winnerId = (await upsertComment(prisma, reply(id)))?.id ?? '';
            }
            return query(args);
          },
        },
      },
    });

    const result = await upsertComment(asPrismaService(racing), reply(id));

    expect(result?.id).toBe(winnerId);
    expect(result?.id).not.toBe(copy?.id);
  });

  it('confirms a send when a sync takes its id at the same moment', async () => {
    const [root, inboundId, id] = [nextId(), nextId(), nextId()];
    const inbound = await receive(inboundId, root);
    const conversation = await prisma.socialConversation.findUniqueOrThrow({
      where: { id: inbound.conversationId },
    });
    const idempotencyKey = randomUUID();
    const pending = await prisma.socialMessage.create({
      data: {
        body: 'good point',
        brandId,
        conversationId: conversation.id,
        direction: 'outbound',
        idempotencyKey,
        organizationId,
        platform: 'twitter',
        status: 'pending',
      },
    });
    let hasSynced = false;
    // The sync commits after the send looked for a copy, before it takes the id.
    const racing = prisma.$extends({
      query: {
        socialMessage: {
          async updateMany({ args, query }) {
            if (args.data.status === 'sent' && !hasSynced) {
              hasSynced = true;
              await upsertComment(
                prisma,
                reply(id, { origin: SocialMessageOrigin.NATIVE }),
              );
            }
            return query(args);
          },
        },
      },
    });

    await markOutboundMessageSent(
      asPrismaService(racing),
      {
        action: 'post_reply',
        body: 'good point',
        conversationId: conversation.id,
        externalMessageId: id,
        messageType: 'reply',
        organizationId,
        outboundMessageId: pending.id,
        userId,
      },
      conversation,
      new Date(),
    );

    expect(hasSynced).toBe(true);
    expect(await row(id)).toMatchObject({
      id: pending.id,
      idempotencyKey,
      status: 'sent',
    });
  });
});
