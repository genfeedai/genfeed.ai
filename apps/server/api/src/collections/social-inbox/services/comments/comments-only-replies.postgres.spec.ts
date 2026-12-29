import { randomUUID } from 'node:crypto';
import { CapturedReplyAnalyticsService } from '@api/analytics/services/captured-reply-analytics.service';
import { PostAnalyticsService } from '@api/collections/posts/services/post-analytics.service';
import { recordExternalPublicationWrite } from '@api/collections/posts/services/post-publication-capture.write';
import { linkExternalPublicationCredentialWrite } from '@api/collections/posts/services/post-publication-credential-link.write';
import { listPublicationInsights } from '@api/collections/posts/services/post-publication-insights.read';
import { upsertComment } from '@api/collections/social-inbox/services/comments/upsert-comment';
import { SourcePostsService } from '@api/collections/source-posts/services/source-posts.service';
import { SocialTimelineService } from '@api/services/social-timeline/social-timeline.service';
import {
  SocialMessageDirection,
  SocialMessageOrigin,
} from '@genfeedai/contracts';
import type { PublicationCaptureOptions } from '@genfeedai/contracts/interfaces/content/extension-publication.interface';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { createCommentsOnlyRepliesExtension } from '@libs/prisma/comments-only-replies.extension';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

/** A disposable, migrated database, never DATABASE_URL. */
const connectionString = process.env.BRAND_DELETE_SAFETY_TEST_DATABASE_URL;

type PostsArgs = ConstructorParameters<typeof SourcePostsService>;
type TimelineArgs = ConstructorParameters<typeof SocialTimelineService>;

describe.skipIf(!connectionString)('replies on PostgreSQL', () => {
  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const prisma = asPrismaService(
    client.$extends(createCommentsOnlyRepliesExtension()) as object,
  );
  const userId = randomUUID();
  const organizationId = randomUUID();
  const brandId = randomUUID();
  const credentialId = randomUUID();
  const scope = { brandId, organizationId, userId };
  const analytics = new CapturedReplyAnalyticsService(prisma);
  const collector = new SourcePostsService(
    prisma,
    createMockLogger(),
    {} as unknown as PostsArgs[2],
    {
      authorize: async () => undefined,
      refresh: async () => undefined,
    } as unknown as PostsArgs[3],
  );
  let followingFeed: Record<string, unknown>[] = [];
  const timeline = new SocialTimelineService(
    prisma,
    { collect: async () => followingFeed } as unknown as TimelineArgs[1],
    {} as unknown as TimelineArgs[2],
  );
  const source = {
    brandId,
    handle: 'followed',
    id: randomUUID(),
    organizationId,
    platform: 'twitter',
    userId,
  };
  let sequence = 0;
  const nextId = () => `${Date.now()}${String(sequence++).padStart(4, '0')}`;

  const commentsOf = (externalMessageId: string) =>
    client.socialMessage.findMany({
      where: { externalMessageId, organizationId },
    });
  const postsOf = (externalId: string) =>
    client.post.findMany({ where: { externalId, organizationId } });
  const collectedRows = (externalId: string) =>
    client.sourcePost.findMany({ where: { externalId, organizationId } });

  /** The content of every table that holds rows of the organization. */
  const organizationTables = async () => {
    const tables = await client.$queryRaw<{ content: string; name: string }[]>`
      SELECT c.table_name AS name, md5(query_to_xml(format(
        'SELECT * FROM %I WHERE "organizationId" = %L ORDER BY 1',
        c.table_name, ${organizationId}::text), true, false, '')::text) AS content
      FROM information_schema.columns c
      JOIN information_schema.tables t USING (table_schema, table_name)
      WHERE c.table_schema = 'public' AND c.column_name = 'organizationId'
        AND t.table_type = 'BASE TABLE'`;
    return new Map(tables.map((table) => [table.name, table.content]));
  };
  const collect = (externalId: string, raw: Record<string, unknown>) =>
    collector.upsertCollectedPosts(source, [
      {
        authorHandle: 'followed',
        authorId: 'followed-id',
        brandId,
        contentType: 'tweet',
        externalId,
        organizationId,
        platform: 'twitter',
        publishedAt: new Date('2026-12-01T10:00:00Z'),
        raw: { authorId: 'followed-id', ...raw },
        sourceId: source.id,
        text: 'collected',
      },
    ]);
  const captureReply = (externalId: string, handle = 'brand') =>
    recordExternalPublicationWrite(
      prisma,
      {
        author: { handle },
        brandId,
        contextUrl: `https://x.com/someone/status/${nextId()}`,
        description: 'my reply',
        externalId,
        platform: 'twitter',
        publicationDate: '2026-12-01T10:00:00.000Z',
        publicationKind: 'reply',
      },
      scope,
    );
  const trackLink = (
    externalId: string,
    thread?: PublicationCaptureOptions['thread'],
  ) =>
    recordExternalPublicationWrite(
      prisma,
      {
        author: { externalId: 'brand-id', handle: 'brand' },
        brandId,
        description: 'pasted link',
        platform: 'twitter',
        publicationDate: '2026-12-01T10:00:00.000Z',
        publicationKind: 'post',
        url: `https://x.com/brand/status/${externalId}`,
      },
      scope,
      { origin: 'link', ...(thread ? { thread } : {}) },
    );
  const insightsOf = async (externalId: string) => {
    const { docs } = await listPublicationInsights(
      prisma,
      { brandId, externalId, limit: 10, page: 1, platform: 'twitter' },
      scope,
    );
    return docs;
  };

  beforeAll(async () => {
    await client.user.create({
      data: { handle: `replies-${userId}`, id: userId },
    });
    await client.organization.create({
      data: {
        id: organizationId,
        label: 'Replies',
        slug: `r-${organizationId}`,
        userId,
      },
    });
    await client.brand.create({
      data: {
        id: brandId,
        label: 'Replies',
        organizationId,
        slug: `r-${brandId}`,
        userId,
      },
    });
    await client.socialSource.create({ data: source });
    await client.credential.create({
      data: {
        brandId,
        externalHandle: 'brand',
        externalId: 'brand-id',
        id: credentialId,
        isConnected: true,
        organizationId,
        platform: 'TWITTER',
        userId,
      },
    });
  });
  afterAll(() => client.$disconnect());

  describe('collected', () => {
    it('stores a reply as a comment and gives the feed item back', async () => {
      const id = nextId();
      const { posts } = await collect(id, { inReplyToId: 'someone' });

      expect(await collectedRows(id)).toEqual([]);
      const [comment] = await commentsOf(id);
      expect(posts).toMatchObject([
        { externalId: id, id: comment?.id, kind: 'REPLY', text: 'collected' },
      ]);
    });

    it('keeps posts, thread segments and unknown items out of the comments', async () => {
      for (const raw of [
        { inReplyToId: null },
        { inReplyToId: 'followed-id' },
        {},
      ]) {
        const id = nextId();
        await collect(id, raw);
        expect(await collectedRows(id)).toHaveLength(1);
        expect(await commentsOf(id)).toEqual([]);
      }
    });

    it('points a row stored before it was known as a reply at the comment', async () => {
      const id = nextId();
      await collect(id, {});
      await collect(id, { inReplyToId: 'someone' });

      const [comment] = await commentsOf(id);
      expect(await collectedRows(id)).toMatchObject([
        { replacedByMessageId: comment?.id },
      ]);
    });

    it.each([false, true])(
      'stays a reply when the platform no longer says so (deleted by a person: %s)',
      async (isDeleted) => {
        const id = nextId();
        await collect(id, { inReplyToId: 'someone' });
        const [comment] = await commentsOf(id);
        await client.socialMessage.updateMany({
          data: { isDeleted },
          where: { externalMessageId: id, organizationId },
        });

        const { posts } = await collect(id, {});

        expect(posts.map((post) => post.id)).toEqual(
          isDeleted ? [] : [comment?.id],
        );
        expect(await collectedRows(id)).toEqual([]);
        expect(await commentsOf(id)).toMatchObject([{ isDeleted }]);
      },
    );

    it('does not bring back a reply a person deleted', async () => {
      const id = nextId();
      await collect(id, { inReplyToId: 'someone' });
      await client.socialMessage.updateMany({
        data: { isDeleted: true },
        where: { externalMessageId: id, organizationId },
      });
      const { posts } = await collect(id, { inReplyToId: 'someone' });

      expect(posts).toEqual([]);
      expect(await collectedRows(id)).toEqual([]);
      expect(await commentsOf(id)).toMatchObject([{ isDeleted: true }]);
    });
  });

  it('keeps a reply in the following feed as a comment only', async () => {
    const [post, reply] = [nextId(), nextId()];
    followingFeed = [
      { externalId: post, raw: { inReplyToId: null } },
      { externalId: reply, raw: { inReplyToId: 'someone' } },
    ].map((item) => ({
      ...item,
      authorHandle: 'followed',
      authorId: 'followed-id',
      contentType: 'tweet',
      platform: 'twitter',
      publishedAt: '2026-12-01T10:00:00Z',
      raw: { authorId: 'followed-id', ...item.raw },
      text: 'from the feed',
    }));
    const { accounts } = await timeline.refresh(scope);

    expect(accounts).toMatchObject([{ status: 'ready' }]);
    expect(accounts[0]?.posts.map((item) => item.externalId).sort()).toEqual([
      post,
      reply,
    ]);
    expect(await collectedRows(post)).toHaveLength(1);
    expect(await collectedRows(reply)).toEqual([]);
    expect(await commentsOf(reply)).toHaveLength(1);
  });

  it('sets nothing off: only comments and their threads change', async () => {
    const [collected, captured, linked, followed] = [
      nextId(),
      nextId(),
      nextId(),
      nextId(),
    ];
    followingFeed = [];
    await timeline.refresh(scope);
    const before = await organizationTables();

    await collect(collected, { inReplyToId: 'someone' });
    await captureReply(captured);
    await trackLink(linked, {
      repliedToAuthorId: 'someone',
      repliedToExternalId: nextId(),
    });
    followingFeed = [
      {
        authorHandle: 'followed',
        authorId: 'followed-id',
        contentType: 'tweet',
        externalId: followed,
        platform: 'twitter',
        publishedAt: '2026-12-01T10:00:00Z',
        raw: { authorId: 'followed-id', inReplyToId: 'someone' },
        text: 'from the feed',
      },
    ];
    await timeline.refresh(scope);

    const after = await organizationTables();
    expect(
      [...after]
        .filter(([name, content]) => before.get(name) !== content)
        .map(([name]) => name)
        .sort(),
      // The feed's source keeps when it was last read.
    ).toEqual(['social_conversations', 'social_messages', 'social_sources']);
    const comments = await client.socialMessage.findMany({
      include: { conversation: true },
      where: {
        externalMessageId: { in: [collected, captured, linked, followed] },
        organizationId,
      },
    });
    expect(comments).toHaveLength(4);
    for (const comment of comments) {
      expect(comment.conversation.unreadCount).toBe(0);
      expect(comment.publishedAt).toEqual(new Date('2026-12-01T10:00:00Z'));
      expect(comment.workflowTriggerStatus).toBeNull();
    }
  });

  describe('captured', () => {
    it('stores a reply as a comment that the insights list once', async () => {
      const id = nextId();
      const first = await captureReply(id);
      const again = await captureReply(id);

      expect(first).toMatchObject({ created: true, isComment: true });
      expect(again).toMatchObject({ created: false, postId: first.postId });
      expect(await postsOf(id)).toEqual([]);
      expect(await insightsOf(id)).toMatchObject([
        { credentialId, id: first.postId, publicationKind: 'reply' },
      ]);
    });

    it('takes a pasted link that answers another account as a reply', async () => {
      const id = nextId();
      const tracked = await trackLink(id, {
        repliedToAuthorId: 'someone',
        repliedToExternalId: nextId(),
      });

      expect(tracked.isComment).toBe(true);
      expect(await postsOf(id)).toEqual([]);
      expect(await commentsOf(id)).toMatchObject([
        { direction: 'outbound', id: tracked.postId },
      ]);
    });

    it('keeps the brand’s own thread as posts', async () => {
      const [head, second, third] = [nextId(), nextId(), nextId()];
      const root = await trackLink(head);
      await trackLink(second, {
        repliedToAuthorId: 'brand-id',
        repliedToExternalId: head,
      });
      await recordExternalPublicationWrite(
        prisma,
        {
          author: { handle: 'brand' },
          brandId,
          contextUrl: `https://x.com/brand/status/${head}`,
          description: 'reported by the extension',
          externalId: third,
          platform: 'twitter',
          publicationDate: '2026-12-01T10:00:00.000Z',
          publicationKind: 'reply',
        },
        scope,
      );

      expect(await postsOf(second)).toMatchObject([{ parentId: root.postId }]);
      expect(await postsOf(third)).toHaveLength(1);
      for (const id of [second, third])
        expect(await commentsOf(id)).toEqual([]);
    });

    it('returns a reply an earlier version stored as a post until it is copied', async () => {
      const id = nextId();
      const old = await client.post.create({
        data: {
          brandId,
          category: 'TEXT',
          description: 'old reply',
          externalId: id,
          organizationId,
          platform: 'twitter',
          source: 'extension',
          targetExecutionState: 'published',
          targetSettings: {
            extensionCapture: { publicationKind: 'reply', version: 1 },
          },
          userId,
        },
      });
      expect(await captureReply(id)).toMatchObject({
        created: false,
        isComment: false,
        postId: old.id,
      });
      expect(await commentsOf(id)).toEqual([]);

      const comment = await upsertComment(prisma, {
        body: 'old reply',
        brandId,
        direction: SocialMessageDirection.OUTBOUND,
        externalMessageId: id,
        organizationId,
        origin: SocialMessageOrigin.EXTENSION,
        platform: 'twitter',
      });
      await client.post.update({
        data: { replacedByMessageId: comment?.id },
        where: { id: old.id },
      });
      expect(await captureReply(id)).toMatchObject({
        created: false,
        isComment: true,
        postId: comment?.id,
      });
    });

    it('makes an unproven reply the brand’s own once its account is linked', async () => {
      const id = nextId();
      const captured = await captureReply(id, 'later');
      expect(captured.credentialId).toBeNull();
      await client.credential.create({
        data: {
          brandId,
          externalHandle: 'later',
          externalId: `later-${id}`,
          id: `later-${id}`,
          isConnected: true,
          organizationId,
          platform: 'TWITTER',
          userId,
        },
      });
      const link = (account: string) =>
        linkExternalPublicationCredentialWrite(
          prisma,
          { brandId, credentialId: account, postId: captured.postId },
          scope,
        );

      await expect(link(credentialId)).rejects.toThrow('does not match');
      expect(await link(`later-${id}`)).toEqual({
        analyticsAvailability: 'eligible',
        credentialId: `later-${id}`,
        postId: captured.postId,
      });
      expect(await commentsOf(id)).toMatchObject([
        { credentialId: `later-${id}`, direction: 'outbound' },
      ]);
    });
  });

  describe('numbers of a captured reply', () => {
    const NUMBERS = { comments: 1, likes: 2, retweets: 3, views: 100 };
    const claimed = async (id: string) =>
      (await analytics.claimDue(organizationId)).filter(
        (reply) => reply.externalId === id,
      );

    it('are collected once per due time and shown in the insights', async () => {
      const id = nextId();
      const { postId } = await captureReply(id);
      const both = await Promise.all([claimed(id), claimed(id)]);
      expect(both.flat()).toEqual([
        { brandId, credentialId, externalId: id, id: postId },
      ]);

      await analytics.record(
        { brandId, credentialId, id: postId, organizationId },
        NUMBERS,
      );
      await analytics.record(
        { brandId, credentialId, id: postId, organizationId },
        { ...NUMBERS, likes: 5 },
      );

      expect(
        await client.socialMessageAnalytics.findMany({
          where: { socialMessageId: postId },
        }),
      ).toMatchObject([{ totalLikes: 5, totalShares: 3, totalViews: 100 }]);
      expect(await insightsOf(id)).toMatchObject([
        { collectionState: 'ready' },
      ]);
      expect(await claimed(id)).toEqual([]);
      expect(await client.postAnalytics.count({ where: { brandId } })).toBe(0);
    });

    it('are collected at once for the one someone asks to refresh', async () => {
      const [id, otherId] = [nextId(), nextId()];
      const { postId } = await captureReply(id);
      await captureReply(otherId);
      await claimed(id);
      expect(await claimed(id)).toEqual([]);

      const asked = await analytics.claimDue(organizationId, postId);

      expect(asked.map((reply) => reply.id)).toEqual([postId]);
      expect(
        await analytics.find({ brandId, organizationId }, postId),
      ).toMatchObject({ externalId: id, platform: 'twitter' });
      expect(
        await analytics.find({ brandId: 'other', organizationId }, postId),
      ).toBeNull();
      await analytics.record(
        { brandId, credentialId, id: postId, organizationId },
        NUMBERS,
      );
      type Unused = ConstructorParameters<typeof PostAnalyticsService>;
      const unused = [{}, {}, {}, {}] as unknown as [
        Unused[2],
        Unused[3],
        Unused[4],
        Unused[5],
      ];
      const summaries = new PostAnalyticsService(
        prisma,
        createMockLogger(),
        ...unused,
      );
      expect(
        await summaries.getPostAnalyticsSummary(postId, organizationId, true),
      ).toMatchObject({
        platforms: { TWITTER: { totalLikes: 2 } },
        totalViews: 100,
      });
    });

    it('are asked for again after a failure, and keep what a sync stored', async () => {
      const id = nextId();
      const { postId } = await captureReply(id);
      await collect(id, { inReplyToId: 'someone' });
      await claimed(id);
      await analytics.recordFailure(
        { brandId, id: postId, organizationId },
        { code: 'analytics.metrics_delayed', isRetryable: true, message: '' },
      );

      const [comment] = await commentsOf(id);
      expect(comment?.metadata).toMatchObject({
        collected: { sourceIds: [source.id] },
        extensionCapture: {
          collectionState: 'failed',
          failureCount: 1,
          publicationKind: 'reply',
        },
      });
      expect(await claimed(id)).toEqual([]);
      const later = Date.now() + 31 * 60 * 1000;
      vi.useFakeTimers({ now: later, toFake: ['Date'] });
      try {
        expect(await claimed(id)).toHaveLength(1);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
