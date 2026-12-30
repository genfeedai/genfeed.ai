import { randomUUID } from 'node:crypto';
import { SocialInboxFacebookIngestionService } from '@api/collections/social-inbox/services/social-inbox-facebook-ingestion.service';
import { SocialInboxIngestionService } from '@api/collections/social-inbox/services/social-inbox-ingestion.service';
import { SocialInboxXNativeIngestionService } from '@api/collections/social-inbox/services/social-inbox-x-native-ingestion.service';
import type {
  TwitterInboxTweet,
  XConversationWindow,
} from '@api/services/integrations/twitter/services/twitter-inbox.service';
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
vi.mock('node:timers/promises', () => ({ setTimeout: async () => undefined }));

/** A disposable, migrated database, never DATABASE_URL. */
const connectionString = process.env.BRAND_DELETE_SAFETY_TEST_DATABASE_URL;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

describe.skipIf(!connectionString)('native comments on PostgreSQL', () => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const userId = randomUUID();
  const organizationId = randomUUID();
  const brandId = randomUUID();
  const scope = { brandId, organizationId, userId };
  let sequence = 0;
  const nextId = () => `${Date.now()}${String(sequence++).padStart(4, '0')}`;

  let accountId: string;
  let credentialId: string;
  let sourceId: string;
  let postId: string;
  let postExternalId: string;
  let mentions: TwitterInboxTweet[];
  /** Everything ever written in the account's conversations on X. */
  let written: TwitterInboxTweet[];
  /** The replies X returned, and so charged for. */
  let billed: string[];
  let pageSize: number;

  const queue = {
    queueTriggerEvent: vi.fn(async (_event: unknown) => 'job'),
  };
  const emit = vi.fn();
  const searchX = async (
    _org: string,
    _brand: string,
    window: XConversationWindow,
  ) => {
    const found = written
      .filter(
        (tweet) =>
          window.conversationIds.includes(tweet.conversationId) &&
          tweet.createdAt >= window.from &&
          tweet.createdAt < window.to,
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const tweets = found.slice(0, Math.min(pageSize, window.limit));
    billed.push(...tweets.map((tweet) => tweet.tweetId));
    return {
      billedPosts: tweets.length,
      billedUsers: tweets.length,
      hasMore: found.length > tweets.length,
      oldestAt: tweets.at(-1)?.createdAt ?? null,
      tweets,
    };
  };
  const listConversationReplies = vi.fn(searchX);
  const twitter = {
    listConversationReplies,
    listMentions: vi.fn(async () => mentions),
    listPostReplies: vi.fn(async (): Promise<TwitterInboxTweet[]> => []),
  };
  const ingestion = new SocialInboxIngestionService(
    asPrismaService(prisma),
    {} as never,
    {} as never,
    twitter as never,
    {} as never,
    { emit } as never,
    { get: () => queue } as never,
    {} as never,
    {} as never,
  );
  const locks = new Set<string>();
  const native = new SocialInboxXNativeIngestionService(
    asPrismaService(prisma),
    ingestion,
    twitter as never,
    {
      acquireLock: async (key: string) =>
        locks.has(key) ? false : Boolean(locks.add(key)),
      releaseLock: async (key: string) => locks.delete(key),
    } as never,
  );

  const reply = (
    ageMs: number,
    changes: Partial<TwitterInboxTweet> = {},
  ): TwitterInboxTweet => ({
    authorId: 'reader',
    authorName: 'Reader',
    authorUsername: 'reader',
    conversationId: postExternalId,
    createdAt: new Date(Date.now() - ageMs),
    inReplyToId: postExternalId,
    text: 'a comment',
    tweetId: nextId(),
    ...changes,
  });
  const sync = async () => {
    const known = await ingestion.ingestXComments(scope);
    const own = await native.ingestNativeXComments(scope);
    return known.messagesCreated + own.messagesCreated;
  };
  /** As if the first sync had run that long ago. */
  const activate = async (ageMs: number) => {
    const time = new Date(
      Math.floor((Date.now() - ageMs) / 1000) * 1000,
    ).toISOString();
    await prisma.socialSource.update({
      data: {
        commentSync: {
          activatedAt: time,
          postIds: [],
          readThrough: time,
          windows: [],
        },
      },
      where: { id: sourceId },
    });
  };
  const messages = () =>
    prisma.socialMessage.findMany({
      include: { conversation: true },
      orderBy: { createdAt: 'asc' },
      where: { credentialId, isDeleted: false, organizationId },
    });
  const storedIds = async () =>
    (await messages()).map((message) => message.externalMessageId).sort();
  const backfill = (maxUsd: number, isDryRun = false) =>
    native.backfillNativeXComments(organizationId, credentialId, {
      isDryRun,
      maxUsd,
    });

  /** The content of every table that holds rows of the organization. */
  const organizationTables = async () => {
    const rows = await prisma.$queryRaw<{ content: string; name: string }[]>`
      SELECT c.table_name AS name, md5(query_to_xml(format(
        'SELECT * FROM %I WHERE "organizationId" = %L ORDER BY 1',
        c.table_name, ${organizationId}::text), true, false, '')::text) AS content
      FROM information_schema.columns c
      JOIN information_schema.tables t USING (table_schema, table_name)
      WHERE c.table_schema = 'public' AND c.column_name = 'organizationId'
        AND t.table_type = 'BASE TABLE'`;
    return new Map(rows.map((row) => [row.name, row.content]));
  };

  beforeAll(async () => {
    await prisma.user.create({ data: { handle: `x-${userId}`, id: userId } });
    await prisma.organization.create({
      data: {
        id: organizationId,
        label: 'X',
        slug: `x-${organizationId}`,
        userId,
      },
    });
    await prisma.brand.create({
      data: {
        id: brandId,
        label: 'X',
        organizationId,
        slug: `x-${brandId}`,
        userId,
      },
    });
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    mentions = [];
    written = [];
    billed = [];
    pageSize = 100;
    locks.clear();
    await prisma.credential.updateMany({
      data: { isConnected: false },
      where: { organizationId },
    });
    accountId = randomUUID();
    credentialId = (
      await prisma.credential.create({
        data: {
          brandId,
          externalId: accountId,
          isConnected: true,
          organizationId,
          platform: 'TWITTER',
          userId,
        },
      })
    ).id;
    sourceId = (
      await prisma.socialSource.create({
        data: {
          brandId,
          credentialId,
          handle: accountId,
          organizationId,
          platform: 'twitter',
          sourceType: 'own-account',
          userId,
        },
      })
    ).id;
    postExternalId = nextId();
    postId = (
      await prisma.sourcePost.create({
        data: {
          brandId,
          contentType: 'tweet',
          externalId: postExternalId,
          kind: 'POST',
          metrics: { comments: 4 },
          organizationId,
          platform: 'twitter',
          publishedAt: new Date(Date.now() - 10 * DAY),
          sourceId,
          text: 'written on X',
        },
      })
    ).id;
  });
  afterAll(() => prisma.$disconnect());

  it('shows a comment on a native post once, also when X lists it as a mention', async () => {
    await activate(60 * MINUTE);
    const comment = reply(5 * MINUTE);
    written = [comment];
    mentions = [comment];

    expect(await sync()).toBe(1);
    expect(await sync()).toBe(0);

    const [stored, ...others] = await messages();
    expect(others).toEqual([]);
    expect(stored).toMatchObject({
      conversation: {
        isInboxVisible: true,
        sourcePostId: postId,
        unreadCount: 1,
      },
      direction: 'inbound',
      externalMessageId: comment.tweetId,
    });
    expect(queue.queueTriggerEvent).toHaveBeenCalledTimes(1);
    expect(billed).toEqual([comment.tweetId]);
  });

  it('links a comment only the search returns to the collected post', async () => {
    await activate(60 * MINUTE);
    written = [reply(5 * MINUTE)];

    await sync();

    expect(await messages()).toMatchObject([
      { postId: null, sourcePostId: postId },
    ]);
  });

  it('reads and pays for nothing on the first sync', async () => {
    written = [reply(5 * MINUTE), reply(3 * DAY)];

    expect(await sync()).toBe(0);

    expect(listConversationReplies).not.toHaveBeenCalled();
    expect(await messages()).toEqual([]);
  });

  it('keeps a reply the brand wrote on X, in the same thread', async () => {
    await activate(60 * MINUTE);
    const comment = reply(6 * MINUTE);
    const own = reply(5 * MINUTE, {
      authorId: accountId,
      inReplyToId: comment.tweetId,
      isOwn: true,
      text: 'thank you',
    });
    written = [comment, own];

    expect(await sync()).toBe(1);

    const [received, sent] = await messages();
    expect(sent).toMatchObject({
      conversationId: received.conversationId,
      direction: 'outbound',
      externalMessageId: own.tweetId,
      origin: 'NATIVE',
      parentMessageId: received.id,
      sourcePostId: postId,
    });
    expect(sent.conversation.unreadCount).toBe(1);
    expect(queue.queueTriggerEvent).toHaveBeenCalledTimes(1);
  });

  it('leaves a post published from Genfeed to the per-post sync', async () => {
    await activate(60 * MINUTE);
    await prisma.post.create({
      data: {
        brandId,
        category: 'TEXT',
        credentialId,
        description: 'from Genfeed',
        externalId: postExternalId,
        organizationId,
        platform: 'twitter',
        userId,
      },
    });

    await sync();

    expect(listConversationReplies).not.toHaveBeenCalled();
  });

  it('goes on where a failed sync stopped, without a gap, rereading only where a page ended', async () => {
    await activate(60 * MINUTE);
    pageSize = 2;
    written = [5, 10, 15, 20].map((age) => reply(age * MINUTE));
    listConversationReplies
      .mockImplementationOnce(searchX)
      .mockRejectedValueOnce(new Error('X is down'));

    await expect(sync()).rejects.toThrow('X is down');
    expect(await storedIds()).toHaveLength(2);
    // A comment written after the sync that failed, read by the next one.
    vi.useFakeTimers({ now: Date.now() + 2 * MINUTE, toFake: ['Date'] });
    try {
      written.push(reply(MINUTE));
      await sync();
    } finally {
      vi.useRealTimers();
    }

    expect(await storedIds()).toEqual(
      written.map((tweet) => tweet.tweetId).sort(),
    );
    // Each page starts in the second the last one ended in, so only the reply
    // a page ended on is read again.
    expect(billed.filter((id, index) => billed.indexOf(id) !== index)).toEqual([
      written[1].tweetId,
      written[2].tweetId,
    ]);
  });

  it('receives old comments on a post that was collected late', async () => {
    await activate(60 * MINUTE);
    await sync();
    const externalId = nextId();
    await prisma.sourcePost.create({
      data: {
        brandId,
        contentType: 'tweet',
        externalId,
        kind: 'POST',
        organizationId,
        platform: 'twitter',
        publishedAt: new Date(Date.now() - 50 * MINUTE),
        sourceId,
      },
    });
    const early = reply(40 * MINUTE, { conversationId: externalId });
    written = [early];

    await sync();

    expect(await storedIds()).toEqual([early.tweetId]);
  });

  it('estimates without a call to X', async () => {
    expect(await backfill(0, true)).toMatchObject({
      estimate: { maxUsd: 0.06, minUsd: 0.02, replies: 4 },
      isComplete: false,
      posts: 1,
      spentUsd: 0,
    });
    expect(listConversationReplies).not.toHaveBeenCalled();
  });

  it('backfills quietly, thirty days at most, and stays quiet afterwards', async () => {
    const recent = reply(60 * MINUTE);
    const old = reply(29 * DAY);
    const tooOld = reply(31 * DAY);
    written = [recent, old, tooOld];

    expect(await backfill(5)).toMatchObject({
      isComplete: true,
      messagesCreated: 2,
      spentUsd: 0.03,
    });
    // The mentions list brings the same comment back later.
    mentions = [recent];
    await sync();

    const stored = await messages();
    expect(await storedIds()).toEqual([recent.tweetId, old.tweetId].sort());
    expect(stored.map((message) => message.conversation.unreadCount)).toEqual([
      0, 0,
    ]);
    expect(queue.queueTriggerEvent).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it('changes nothing but the comments, their thread and the position', async () => {
    const latestMessageAt = new Date();
    const thread = await prisma.socialConversation.create({
      data: {
        brandId,
        conversationType: 'comment',
        credentialId,
        externalConversationId: postExternalId,
        isInboxVisible: true,
        latestMessageAt,
        latestMessageText: 'the newest message',
        organizationId,
        platform: 'twitter',
        status: 'archived',
      },
    });
    written = [reply(60 * MINUTE), reply(20 * DAY)];
    const before = await organizationTables();

    expect(await backfill(5)).toMatchObject({ messagesCreated: 2 });

    const after = await organizationTables();
    // No notification, email, workflow, bot answer, campaign or credit row.
    expect(
      [...after.keys()]
        .filter((name) => after.get(name) !== before.get(name))
        .sort(),
    ).toEqual(['social_conversations', 'social_messages', 'social_sources']);
    expect(after.size).toBeGreaterThan(100);
    expect(
      await prisma.socialConversation.findUnique({ where: { id: thread.id } }),
    ).toMatchObject({
      inboundSequence: 0,
      latestMessageAt,
      latestMessageText: 'the newest message',
      status: 'archived',
      unreadCount: 0,
    });
    expect((await messages()).map((message) => message.createdAt)).toEqual(
      written.map((tweet) => tweet.createdAt).reverse(),
    );
  });

  it('does not retry the workflow of a comment that was already stored', async () => {
    const comment = reply(60 * MINUTE);
    mentions = [comment];
    await sync();
    await prisma.socialMessage.updateMany({
      data: { workflowTriggerStatus: 'failed' },
      where: { externalMessageId: comment.tweetId, organizationId },
    });
    queue.queueTriggerEvent.mockClear();
    written = [comment];

    expect(await backfill(5)).toMatchObject({ messagesCreated: 0 });

    expect(billed).toEqual([comment.tweetId]);
    expect(await messages()).toMatchObject([
      { workflowTriggerStatus: 'failed' },
    ]);
    expect(queue.queueTriggerEvent).not.toHaveBeenCalled();
  });

  it('stops at the dollar limit and resumes on the next call', async () => {
    written = Array.from({ length: 25 }, (_, index) =>
      reply((index + 60) * MINUTE),
    );

    const first = await backfill(0.15);
    expect(first).toMatchObject({ isComplete: false, messagesCreated: 10 });
    expect(first.spentUsd).toBeLessThanOrEqual(0.15);
    await backfill(0.15);
    const last = await backfill(0.3);

    expect(last.isComplete).toBe(true);
    expect(await storedIds()).toHaveLength(25);
    billed = [];
    expect(await backfill(5)).toMatchObject({ isComplete: true, spentUsd: 0 });
    expect(billed).toEqual([]);
  });

  it('stores what a Facebook Page wrote itself once, next to what it answers', async () => {
    const pageId = randomUUID();
    const page = await prisma.credential.create({
      data: {
        brandId,
        externalId: pageId,
        isConnected: true,
        organizationId,
        platform: 'FACEBOOK',
        userId,
      },
    });
    const thread = `${pageId}_1`;
    const comment = (id: string, isFromPage: boolean) => ({
      authorExternalId: isFromPage ? pageId : 'reader',
      commentId: `${pageId}_${id}`,
      createdAt: new Date(Date.now() - 5 * MINUTE + Number(id) * 1000),
      isFromPage,
      postId: `${pageId}_post`,
      text: `comment ${id}`,
      threadId: thread,
    });
    const facebook = new SocialInboxFacebookIngestionService(
      ingestion,
      {
        ensureWebhookSubscription: async () => undefined,
        listPageComments: async () => [
          comment('3', true),
          comment('2', true),
          comment('1', false),
        ],
      } as never,
      { get: () => undefined } as never,
      createMockLogger(),
    );
    const run = () => facebook.ingestFacebookComments(scope);
    expect(await run()).toEqual({
      conversationsCreated: 1,
      messagesCreated: 1,
    });
    // One of the two was sent from Genfeed: its stored row is the comment.
    await prisma.socialMessage.updateMany({
      data: { origin: 'INBOX' },
      where: { externalMessageId: `${pageId}_2`, organizationId },
    });

    expect(await run()).toEqual({
      conversationsCreated: 0,
      messagesCreated: 0,
    });

    const stored = await prisma.socialMessage.findMany({
      include: { conversation: true },
      orderBy: { externalMessageId: 'asc' },
      where: { credentialId: page.id, organizationId },
    });
    expect(
      stored.map(({ direction, origin }) => ({ direction, origin })),
    ).toEqual([
      { direction: 'inbound', origin: 'SYNC' },
      { direction: 'outbound', origin: 'INBOX' },
      { direction: 'outbound', origin: 'NATIVE' },
    ]);
    expect(new Set(stored.map((row) => row.conversationId)).size).toBe(1);
    expect(stored[0].conversation.unreadCount).toBe(1);
  });
});
