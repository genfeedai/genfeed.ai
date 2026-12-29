import { randomUUID } from 'node:crypto';
import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import {
  findPublicationInsight,
  listPublicationInsights,
} from '@api/collections/posts/services/post-publication-insights.read';
import { findCollectedReplies } from '@api/collections/source-posts/services/collected-replies/collected-reply.read';
import { SourcePostsService } from '@api/collections/source-posts/services/source-posts.service';
import { XGrowthReportService } from '@api/endpoints/analytics/x-growth-report/x-growth-report.service';
import { SocialTimelineService } from '@api/services/social-timeline/social-timeline.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { type Prisma, PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client } from 'pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { copyLegacyReplies } from './copy-legacy-replies';
import type { LegacyReplyCommand } from './legacy-replies.types';
import { runLegacyReplies } from './run-legacy-replies';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

/**
 * A disposable, migrated database of its own: the commands work on every
 * organization, and the tests empty the tables they use.
 */
const connectionString = process.env.LEGACY_REPLIES_TEST_DATABASE_URL;
if (connectionString !== undefined) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    !url.pathname.startsWith('/legacy_replies')
  )
    throw new Error('A disposable local legacy-replies database is required.');
}

/** Deleted rows too. */
const ANY_STATE = [{ isDeleted: false }, { isDeleted: true }];
const CAPTURED = '1900000000000000001';
const LINKED = '1900000000000000003';
const SEGMENT = '1900000000000000002';
const DAY = 24 * 60 * 60_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);

describe.skipIf(!connectionString)('replies stored as posts', () => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const client = new Client({ connectionString });
  const userId = randomUUID();
  const organizationId = randomUUID();
  const brandId = randomUUID();
  const scope = { brandId, organizationId, userId };

  let accountSourceId: string;
  let secondSourceId: string;
  let ownSourceId: string;
  let timelineSourceId: string;
  let credentialId: string;
  let timelinePosts: Array<Record<string, unknown>>;

  const collector = new SourcePostsService(
    asPrismaService(prisma),
    createMockLogger(),
    {} as never,
    {
      authorize: async () => undefined,
      refresh: async () => undefined,
    } as never,
  );
  let nativeAction: (request: unknown) => Promise<{ status: string }>;
  const sentToX: string[] = [];
  const timelineOn = (client: PrismaService) =>
    new SocialTimelineService(
      client,
      {
        collect: async () => timelinePosts,
        execute: async (
          _scope: unknown,
          _credentialId: string,
          _platform: string,
          action: { externalId: string },
        ) => {
          sentToX.push(action.externalId);
          return 'sent';
        },
      } as never,
      {
        registerAction: (_id: string, handler: typeof nativeAction) => {
          nativeAction = handler;
        },
        registerWorkflow: () => undefined,
      } as never,
      createMockLogger(),
    );
  const timeline = timelineOn(asPrismaService(prisma));
  timeline.onModuleInit();

  const growthReport = new XGrowthReportService(
    {
      getPublicationInsights: (
        ...[query, by]: [
          Parameters<typeof listPublicationInsights>[1],
          Parameters<typeof listPublicationInsights>[2],
        ]
      ) => listPublicationInsights(asPrismaService(prisma), query, by),
    } as never,
    asPrismaService(prisma),
  );

  const run = async (command: LegacyReplyCommand, isLive = true) => {
    const lines: string[] = [];
    await runLegacyReplies(prisma, client, { command, isLive }, (line) =>
      lines.push(line),
    );
    return lines;
  };
  const collectedReply = (
    externalId: string,
    changes: Partial<Prisma.SourcePostUncheckedCreateInput> = {},
  ) =>
    prisma.sourcePost.create({
      data: {
        authorHandle: 'reader',
        authorId: 'reader-1',
        brandId,
        collectedAt: daysAgo(3),
        contentType: 'tweet',
        externalId,
        hashtags: ['one'],
        inReplyToExternalId: 'elsewhere',
        kind: 'REPLY',
        metrics: { likes: 7 },
        organizationId,
        platform: 'twitter',
        publishedAt: daysAgo(4),
        raw: {
          conversationId: 'elsewhere',
          inReplyToId: 'someone',
          inReplyToPostId: 'elsewhere',
        },
        sourceId: accountSourceId,
        text: `text of ${externalId}`,
        ...changes,
      },
    });
  /** Named by its parent's link, or by its own. */
  const capturedReply = (externalId: string, contextUrl: string | null) =>
    prisma.post.create({
      data: {
        analyticsCollectionState: 'unavailable',
        brandId,
        category: 'TEXT',
        credentialId,
        description: `text of ${externalId}`,
        externalId,
        organizationId,
        platform: 'twitter',
        publicationDate: daysAgo(5),
        source: 'extension',
        targetExecutionState: 'published',
        targetSettings: {
          extensionCapture: {
            author: { handle: '@Brand' },
            contextUrl,
            observedVisibility: 'public',
            publicationKind: 'reply',
            version: 1,
          },
        },
        url: contextUrl ? null : `https://x.com/brand/status/${externalId}`,
        userId,
      },
    });
  const comment = (externalMessageId: string) =>
    prisma.socialMessage.findFirst({
      include: { analytics: true, conversation: true },
      where: {
        externalMessageId,
        organizationId,
        OR: ANY_STATE,
      },
    });
  const row = (id: string) =>
    prisma.sourcePost.findFirstOrThrow({
      where: { id, OR: ANY_STATE },
    });
  /** The content of every table that holds rows of the organization. */
  const organizationTables = async () => {
    const tables = await prisma.$queryRaw<{ content: string; name: string }[]>`
      SELECT c.table_name AS name, md5(query_to_xml(format(
        'SELECT * FROM %I WHERE "organizationId" = %L ORDER BY 1',
        c.table_name, ${organizationId}::text), true, false, '')::text) AS content
      FROM information_schema.columns c
      JOIN information_schema.tables t USING (table_schema, table_name)
      WHERE c.table_schema = 'public' AND c.column_name = 'organizationId'
        AND t.table_type = 'BASE TABLE'`;
    return new Map(tables.map((table) => [table.name, table.content]));
  };
  /** What people see: the feeds, the following feed and the growth report. */
  const views = async () => {
    const [list, week, bySource, accounts, insights, growth] =
      await Promise.all([
        collector.listByBrand(scope, { limit: 100 }),
        collector.getWeeklyCorpus(organizationId, brandId, 30, 100),
        collector.countRecentPostsBySource(organizationId, brandId, 30),
        timeline.read(scope),
        listPublicationInsights(
          asPrismaService(prisma),
          { brandId, limit: 100, source: 'extension' },
          scope,
        ),
        growthReport.build(
          scope,
          {
            credentialId,
            period: {
              from: daysAgo(20).toISOString(),
              to: new Date().toISOString(),
            },
          },
          new Date(),
        ),
      ]);
    const item = (post: {
      externalId: string;
      metrics?: unknown;
      text?: string | null;
    }) => `${post.externalId}|${post.text}|${JSON.stringify(post.metrics)}`;
    return {
      bySource,
      // One reply of two sources is one comment, so it is listed once.
      corpus: [...new Set(week.posts.map(item))].sort(),
      growth: {
        rows: growth.activity.rows
          .map(({ postId: _postId, ...activity }) => JSON.stringify(activity))
          .sort(),
        summary: growth.activity.summary,
      },
      insights: insights.docs
        .map(({ id: _id, ...doc }) => JSON.stringify(doc))
        .sort(),
      insightsTotal: insights.totalDocs,
      list: [...new Set(list.docs.map(item))].sort(),
      timeline: accounts.accounts.flatMap((account) =>
        account.posts.map((post) => item(post)),
      ),
    };
  };

  beforeAll(async () => {
    await client.connect();
    await prisma.user.create({ data: { handle: `r-${userId}`, id: userId } });
    await prisma.organization.create({
      data: {
        id: organizationId,
        label: 'Replies',
        slug: `r-${organizationId}`,
        userId,
      },
    });
    await prisma.brand.create({
      data: {
        id: brandId,
        label: 'Replies',
        organizationId,
        slug: `r-${brandId}`,
        userId,
      },
    });
    credentialId = (
      await prisma.credential.create({
        data: {
          brandId,
          externalHandle: 'brand',
          externalId: 'brand-1',
          isConnected: true,
          organizationId,
          platform: 'TWITTER',
          userId,
        },
      })
    ).id;
    const source = async (sourceType: string, handle: string, own = false) =>
      (
        await prisma.socialSource.create({
          data: {
            brandId,
            credentialId: own ? credentialId : null,
            handle,
            organizationId,
            platform: 'twitter',
            sourceType,
            userId,
          },
        })
      ).id;
    accountSourceId = await source('account', 'followed');
    secondSourceId = await source('account', 'followed-too');
    ownSourceId = await source('own-account', 'brand', true);
    timelineSourceId = await source(
      'timeline',
      `timeline:${credentialId}`,
      true,
    );
  });
  beforeEach(async () => {
    timelinePosts = [];
    sentToX.length = 0;
    await prisma.$executeRawUnsafe(
      'TRUNCATE "source_post_native_actions", "social_message_analytics", "social_messages", "social_conversations", "source_posts", "post_analytics", "posts" CASCADE',
    );
  });
  afterAll(async () => {
    await client.end();
    await prisma.$disconnect();
  });

  /** One of everything the copy can meet. */
  async function seedEverything() {
    await collectedReply('plain');
    await collectedReply('plain', { sourceId: secondSourceId });
    await collectedReply('undated', { publishedAt: null });
    await collectedReply('own', {
      authorHandle: 'brand',
      sourceId: ownSourceId,
    });
    await collectedReply('followed', { sourceId: timelineSourceId });
    await collectedReply('a-post', { inReplyToExternalId: null, kind: 'POST' });
    await collectedReply('unknown', { kind: null });
    await collectedReply('deleted');
    await collectedReply('in-inbox');
    const captured = await capturedReply(
      CAPTURED,
      'https://x.com/someone/status/77',
    );
    const { id: longId } = await capturedReply(LINKED, null);
    await prisma.post.update({
      data: { description: 'a long reply '.repeat(1_000).trim() },
      where: { id: longId, organizationId },
    });
    await capturedReply(SEGMENT, 'https://x.com/brand/status/78');
    await prisma.postAnalytics.createMany({
      data: [2, 1].map((day) => ({
        brandId,
        credentialId,
        date: daysAgo(day),
        metricAvailability: { totalLikes: 'available' },
        organizationId,
        platform: 'TWITTER' as const,
        postId: captured.id,
        totalLikes: 10 - day,
        userId,
      })),
    });
    const thread = await prisma.socialConversation.create({
      data: {
        brandId,
        credentialId,
        externalConversationId: 'elsewhere',
        latestMessageAt: daysAgo(1),
        latestMessageText: 'newest',
        organizationId,
        platform: 'twitter',
        unreadCount: 1,
      },
    });
    const message = {
      body: 'text of in-inbox',
      brandId,
      conversationId: thread.id,
      createdAt: daysAgo(4),
      direction: 'inbound',
      organizationId,
      platform: 'twitter',
    };
    await prisma.socialMessage.createMany({
      data: [
        { ...message, externalMessageId: 'in-inbox' },
        { ...message, externalMessageId: 'deleted', isDeleted: true },
      ],
    });
    return thread.id;
  }

  it('shows the same feeds and growth report before the copy, after it, hidden and undone', async () => {
    await seedEverything();
    // Its comment was deleted by a person, so it leaves the feeds with it.
    await prisma.sourcePost.deleteMany({ where: { externalId: 'deleted' } });
    const before = await views();
    expect(before.insightsTotal).toBe(3);
    expect(before.list).toHaveLength(7);

    await run('copy');
    expect(await views()).toEqual(before);
    await run('hide');
    expect(await views()).toEqual(before);
    await run('undo');
    expect(await views()).toEqual(before);
  });

  it('sets nothing off: only the stored replies and comments change', async () => {
    const threadId = await seedEverything();
    const before = await organizationTables();
    const inbox = await prisma.socialConversation.findUniqueOrThrow({
      where: { id: threadId },
    });

    await run('copy');
    await run('hide');

    const after = await organizationTables();
    expect(
      [...after]
        .flatMap(([name, content]) =>
          before.get(name) === content ? [] : [name],
        )
        .sort(),
    ).toEqual([
      'posts',
      'social_conversations',
      'social_message_analytics',
      'social_messages',
      'source_posts',
    ]);
    expect(
      await prisma.socialConversation.findUniqueOrThrow({
        where: { id: threadId },
      }),
    ).toEqual(inbox);
    const threads = await prisma.socialConversation.findMany({
      where: { id: { not: threadId }, organizationId },
    });
    expect(
      threads.filter((item) => item.unreadCount > 0 || item.isInboxVisible),
    ).toEqual([]);
    const messages = await prisma.socialMessage.findMany({
      where: { organizationId },
    });
    expect(messages.map((item) => item.workflowTriggerStatus)).toEqual(
      messages.map(() => null),
    );
  });

  it('keeps old comments old, also when nothing says when they were published', async () => {
    const dated = await collectedReply('dated');
    const undated = await collectedReply('undated', {
      publishedAt: null,
      raw: {
        conversationId: 'another-thread',
        inReplyToId: 'someone',
        inReplyToPostId: 'another-thread',
      },
    });
    await run('copy');

    expect((await comment('dated'))?.createdAt).toEqual(dated.publishedAt);
    const stored = await comment('undated');
    expect(stored?.createdAt).toEqual(undated.collectedAt);
    expect(stored?.publishedAt).toBeNull();
    expect(stored?.conversation.latestMessageAt).toEqual(undated.collectedAt);
  });

  it('copies each reply once, points at its comment and leaves what is no reply', async () => {
    await seedEverything();
    const [line] = (await run('copy', false)).filter((text) =>
      text.includes('source_posts'),
    );
    expect(line).toContain('commentDeleted=1 copied=6 failed=0');
    expect(await comment('plain')).toBeNull();

    await run('copy');
    const plain = await comment('plain');
    const rows = await prisma.sourcePost.findMany({
      where: { externalId: 'plain', organizationId },
    });
    expect(rows.map((item) => item.replacedByMessageId)).toEqual([
      plain?.id,
      plain?.id,
    ]);
    expect(plain).toMatchObject({
      direction: 'observed',
      isInboxVisible: false,
    });
    expect(await comment('own')).toMatchObject({ direction: 'outbound' });
    expect(await comment('in-inbox')).toMatchObject({ direction: 'inbound' });
    expect(await comment('deleted')).toMatchObject({ isDeleted: true });
    const captured = await comment(CAPTURED);
    expect(captured?.analytics.map((item) => item.totalLikes).sort()).toEqual([
      8, 9,
    ]);
    for (const externalId of ['a-post', 'unknown', SEGMENT])
      expect(await comment(externalId)).toBeNull();

    const copied = await organizationTables();
    expect(await run('copy')).toEqual([
      expect.stringMatching(/posts .*copied=0 .*threadSegment=1/),
    ]);
    expect(await organizationTables()).toEqual(copied);
  });

  it('finishes a copy that stopped halfway, and hides nothing until it has', async () => {
    const first = await collectedReply('first');
    const second = await collectedReply('second');
    const refuse = (sql: string) => client.query(sql);
    await refuse(`CREATE FUNCTION refuse_second() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN IF NEW."externalId" = 'second' THEN RAISE EXCEPTION 'stopped'; END IF; RETURN NEW; END $$`);
    await refuse(
      'CREATE TRIGGER refuse_second BEFORE UPDATE ON "source_posts" FOR EACH ROW EXECUTE FUNCTION refuse_second()',
    );
    try {
      await expect(run('copy')).rejects.toThrow('1 replies were not copied');
      // The comment and its pointer are one step: neither is there.
      expect(await comment('second')).toBeNull();
      expect((await row(first.id)).replacedByMessageId).toBeTruthy();
      await expect(run('hide')).rejects.toThrow('nothing was hidden');
      expect((await row(first.id)).isDeleted).toBe(false);
    } finally {
      await refuse('DROP FUNCTION refuse_second() CASCADE');
    }

    await expect(run('hide')).rejects.toThrow('nothing was hidden');
    await run('copy');
    expect(await run('hide')).toEqual([
      'live count hide posts 0',
      'live count hide source_posts 2',
    ]);
    expect(await row(second.id)).toMatchObject({ isDeleted: true });
  });

  it('brings back what it hid, except a reply whose comment a person deleted since', async () => {
    const kept = await collectedReply('kept');
    const removed = await collectedReply('removed');
    const deletedBefore = await collectedReply('gone', { isDeleted: true });
    await run('copy');
    expect(await run('hide', false)).toContain(
      'dry-run count hide source_posts 2',
    );
    expect((await row(kept.id)).isDeleted).toBe(false);
    await run('hide');
    await prisma.socialMessage.updateMany({
      data: { isDeleted: true },
      where: { externalMessageId: 'removed', organizationId },
    });

    expect(await run('undo')).toContain('live count undo source_posts 1');
    expect(await row(kept.id)).toMatchObject({
      isDeleted: false,
      replacedAt: null,
    });
    expect((await row(removed.id)).isDeleted).toBe(true);
    expect((await row(deletedBefore.id)).isDeleted).toBe(true);
    // Hidden again by a second run, with the same comments.
    expect(await run('copy')).toEqual(['live count copy nothing left']);
    expect(await run('hide')).toContain('live count hide source_posts 1');
  });

  it('a later collection neither brings a hidden row back nor stores the reply twice', async () => {
    const collected = await collectedReply('again');
    const followed = await collectedReply('followed', {
      sourceId: timelineSourceId,
    });
    await run('copy');
    await run('hide');
    const stored = await comment('again');
    const input = {
      authorHandle: 'reader',
      contentType: 'tweet',
      kind: 'REPLY',
      platform: 'twitter',
      publishedAt: daysAgo(4),
      raw: {
        conversationId: 'elsewhere',
        inReplyToId: 'someone',
        inReplyToPostId: 'elsewhere',
      },
      text: 'text',
    };
    for (const _attempt of [1, 2])
      await collector.upsertCollectedPosts(
        {
          brandId,
          id: accountSourceId,
          organizationId,
          platform: 'twitter',
        } as never,
        [{ ...input, externalId: 'again', metrics: { likes: 20 } }] as never,
      );
    timelinePosts = [
      {
        ...input,
        externalId: 'followed',
        metrics: { likes: 1 },
        publishedAt: daysAgo(4).toISOString(),
        // This time the platform does not say that it is a reply.
        raw: {},
      },
    ];
    await timeline.refresh(scope, credentialId);

    for (const { id } of [collected, followed])
      expect((await row(id)).isDeleted).toBe(true);
    expect(
      await prisma.socialMessage.count({ where: { organizationId } }),
    ).toBe(2);
    expect((await comment('again'))?.id).toBe(stored?.id);
    const { docs } = await collector.listByBrand(scope, { limit: 100 });
    expect(docs.map((post) => post.externalId).sort()).toEqual([
      'again',
      'followed',
    ]);
    expect(docs.find((post) => post.externalId === 'again')?.metrics).toEqual({
      likes: 20,
    });
  });

  it('likes a reply in the following feed, by its comment or by a link saved before the copy', async () => {
    const { id: savedId } = await collectedReply('liked', {
      sourceId: timelineSourceId,
    });
    const like = (postId: string, idempotencyKey: string) =>
      nativeAction({
        context: { organizationId, userId },
        input: {
          request: {
            ...scope,
            action: 'like',
            credentialId,
            idempotencyKey,
            postId,
          },
        },
      });
    await like(savedId, 'before the copy');
    await run('copy');
    await run('hide');
    const { accounts } = await timeline.read(scope);
    const [shown] = accounts.flatMap((account) => account.posts);
    expect(await like(shown.id, 'after')).toMatchObject({
      status: 'completed',
    });
    await like(savedId, 'from a saved link');

    expect(sentToX).toEqual(['liked', 'liked', 'liked']);
    const receipts = await prisma.sourcePostNativeAction.findMany({
      orderBy: { createdAt: 'asc' },
      where: { organizationId },
    });
    expect(receipts.map((item) => [item.postId, item.messageId])).toEqual([
      [savedId, null],
      [null, shown.id],
      [null, shown.id],
    ]);
  });

  it('shows every item once, page by page, in the order of the whole list', async () => {
    await seedEverything();
    await collectedReply('older-undated', {
      collectedAt: daysAgo(9),
      publishedAt: null,
    });
    await collectedReply('undated-post', {
      collectedAt: daysAgo(6),
      kind: 'POST',
      publishedAt: null,
    });
    await run('copy');
    const feed = (limit: number, page = 1) =>
      collector.listByBrand(scope, { limit, page });
    const insights = (limit: number, page = 1) =>
      listPublicationInsights(
        asPrismaService(prisma),
        { brandId, limit, page, source: 'extension' },
        scope,
      );
    const paged = async (
      read: (
        limit: number,
        page: number,
      ) => Promise<{ docs: { id: string }[] }>,
      limit: number,
    ) => {
      const found: string[] = [];
      for (let page = 1; ; page += 1) {
        const { docs } = await read(limit, page);
        if (docs.length === 0) return found;
        found.push(...docs.map((doc) => doc.id));
      }
    };

    const all = await feed(100);
    expect(all.docs).toHaveLength(all.total);
    expect(all.docs.slice(0, 3).map((doc) => doc.externalId)).toEqual([
      'undated',
      'undated-post',
      'older-undated',
    ]);
    const allInsights = await insights(100);
    for (const limit of [1, 2, 3]) {
      expect(await paged(feed, limit)).toEqual(all.docs.map((doc) => doc.id));
      expect(await paged(insights, limit)).toEqual(
        allInsights.docs.map((doc) => doc.id),
      );
    }
  });

  it('dates and orders a copied reply like the original', async () => {
    await collectedReply('dated', { publishedAt: daysAgo(6) });
    await collectedReply('dated-later', {
      collectedAt: daysAgo(1),
      publishedAt: null,
    });
    await collectedReply('undated', { publishedAt: null });
    await run('copy');
    // A later collection learns that it is an old one.
    await prisma.socialMessage.updateMany({
      data: { publishedAt: daysAgo(20) },
      where: { externalMessageId: 'dated-later', organizationId },
    });

    const week = await collector.getWeeklyCorpus(organizationId, brandId, 7);
    expect(week.posts.map((post) => post.externalId)).toEqual([
      'undated',
      'dated',
    ]);
    const first = async (isUndatedLast: boolean) =>
      (
        await findCollectedReplies(
          prisma,
          organizationId,
          { brandId },
          { isUndatedLast, take: 1 },
        )
      ).map((reply) => reply.externalId);
    expect(await first(false)).toEqual(['undated']);
    expect(await first(true)).toEqual(['dated']);
  });

  it.each(OUTSIDE_CALLERS)(
    'keeps YouTube replies from %s, and fills the page with others',
    async (_name, caller) => {
      await collectedReply('on-youtube', {
        platform: 'youtube',
        publishedAt: daysAgo(1),
      });
      await collectedReply('on-x');
      await run('copy');
      const newest = () =>
        findCollectedReplies(prisma, organizationId, { brandId }, { take: 1 });

      const [outside] = await runWithActionOrigin(caller, newest);
      expect(outside.externalId).toBe('on-x');
      expect((await newest())[0].externalId).toBe('on-youtube');
    },
  );

  it('opens a captured reply by the id it had before the copy', async () => {
    const captured = await capturedReply(LINKED, null);
    await run('copy');
    await run('hide');

    const open = (brand = brandId) =>
      findPublicationInsight(asPrismaService(prisma), captured.id, {
        ...scope,
        brandId: brand,
      });
    expect(await open()).toMatchObject({
      externalId: LINKED,
      id: (await comment(LINKED))?.id,
    });
  });

  it('copies nothing of a reply a person deletes while the copy runs', async () => {
    const collected = await collectedReply('deleted-meanwhile');
    const captured = await capturedReply(LINKED, null);
    const racing = prisma.$extends({
      query: {
        socialMessage: {
          async createMany({ args, query }) {
            await client.query(
              'UPDATE "source_posts" SET "isDeleted" = true WHERE "id" = $1',
              [collected.id],
            );
            await client.query(
              'UPDATE "posts" SET "isDeleted" = true WHERE "id" = $1',
              [captured.id],
            );
            return query(args);
          },
        },
      },
    });

    const report = await copyLegacyReplies(asPrismaService(racing), true);

    expect(report.counts.map(({ counts }) => counts)).toEqual([
      expect.objectContaining({ copied: 0, originalDeleted: 1 }),
    ]);
    expect(await comment('deleted-meanwhile')).toBeNull();
  });

  it('refreshes a copied reply that no longer says it is one', async () => {
    await collectedReply('back', { sourceId: timelineSourceId });
    await run('copy');
    timelinePosts = [];
    await timeline.refresh(scope, credentialId);
    const shown = async () =>
      (await timeline.read(scope)).accounts.flatMap((account) =>
        account.posts.map((post) => post.metrics),
      );
    expect(await shown()).toEqual([]);

    timelinePosts = [
      {
        contentType: 'tweet',
        externalId: 'back',
        metrics: { likes: 30 },
        platform: 'twitter',
        publishedAt: daysAgo(4).toISOString(),
        raw: {},
        text: 'text of back',
      },
    ];
    await timeline.refresh(scope, credentialId);

    expect(await shown()).toEqual([{ likes: 30 }]);
  });

  it('lets no other refresh start before the replies are stored', async () => {
    timelinePosts = [
      {
        contentType: 'tweet',
        externalId: 'new-reply',
        platform: 'twitter',
        publishedAt: daysAgo(4).toISOString(),
        raw: { inReplyToId: 'someone', inReplyToPostId: 'elsewhere' },
        text: 'text',
      },
    ];
    const status = async () =>
      (
        await prisma.socialSource.findUniqueOrThrow({
          where: { id: timelineSourceId },
        })
      ).lastSyncStatus;
    const during: unknown[] = [];
    const watched = prisma.$extends({
      query: {
        socialMessage: {
          async createMany({ args, query }) {
            during.push(await status());
            return query(args);
          },
        },
      },
    });

    await timelineOn(asPrismaService(watched)).refresh(scope, credentialId);

    expect(during).toEqual(['refreshing']);
    expect(await status()).toBe('ready');
  });

  it('runs one command at a time', async () => {
    const other = new Client({ connectionString });
    await other.connect();
    try {
      await other.query(
        "SELECT pg_advisory_lock(hashtextextended('legacy-replies', 0))",
      );
      await expect(run('copy')).rejects.toThrow('is running');
    } finally {
      await other.end();
    }
  });
});
