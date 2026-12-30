import type { TwitterInboxTweet } from '@api/services/integrations/twitter/services/twitter-inbox.service';
import { Prisma } from '@genfeedai/prisma';
import {
  CronXReplyWatchService,
  matchRepliesToPosts,
} from '@workers/crons/x-replies/cron.x-reply-watch.service';
import {
  X_REPLY_WATCH_LOCK_KEY,
  X_REPLY_WATCH_MAX_PAGES,
  X_REPLY_WATCH_WINDOW_MS,
  xReplyWatchBackoffKey,
  xReplyWatchCursorKey,
  xReplyWatchPendingNotifyKey,
  xReplyWatchResumeKey,
} from '@workers/crons/x-replies/x-reply-watch.constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-09-25T12:00:00.000Z');

function credential(id: string, organizationId = `org-${id}`) {
  return {
    brandId: `brand-${id}`,
    externalHandle: `handle_${id}`,
    id,
    organizationId,
    userId: `user-${id}`,
    username: null,
  };
}

function post(
  id: string,
  credentialId: string,
  externalId: string,
  organizationId = `org-${credentialId}`,
) {
  return {
    brandId: `brand-${credentialId}`,
    credentialId,
    description: `post ${id}`,
    externalId,
    id,
    label: null,
    organizationId,
    url: null,
  };
}

function tweet(
  tweetId: string,
  overrides: Partial<TwitterInboxTweet> = {},
): TwitterInboxTweet {
  return {
    authorId: `author-${tweetId}`,
    authorUsername: `fan_${tweetId}`,
    conversationId: tweetId,
    createdAt: NOW,
    inReplyToId: null,
    text: `tweet ${tweetId}`,
    tweetId,
    ...overrides,
  };
}

function setup() {
  const cache = new Map<string, unknown>();
  const cacheService = {
    acquireLock: vi.fn().mockResolvedValue(true),
    get: vi.fn(async (key: string) => cache.get(key) ?? null),
    del: vi.fn(async (key: string) => cache.delete(key)),
    releaseLock: vi.fn().mockResolvedValue(true),
    set: vi.fn(async (key: string, value: unknown) => {
      cache.set(key, value);
      return true;
    }),
  };
  const prisma = {
    credential: { findMany: vi.fn().mockResolvedValue([]) },
    post: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const twitterService = {
    handleAuthorizationError: vi.fn().mockResolvedValue(false),
    listMentionsPage: vi.fn().mockResolvedValue({ tweets: [] }),
  };
  const socialInboxService = {
    ingestXPostReplies: vi.fn().mockResolvedValue({
      conversationsCreated: 0,
      createdMessages: [],
      messagesCreated: 0,
    }),
  };
  const notifications = {
    recordNewReplies: vi.fn().mockResolvedValue('delivery-1'),
  };
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const service = new CronXReplyWatchService(
    prisma as never,
    cacheService as never,
    twitterService as never,
    socialInboxService as never,
    notifications as never,
    logger as never,
  );
  return {
    cache,
    cacheService,
    logger,
    notifications,
    prisma,
    service,
    socialInboxService,
    twitterService,
  };
}

type Where = Record<string, unknown>;

/** The parts of Prisma's `where` the post query uses, applied to one row. */
function matches(row: Where, where: Where): boolean {
  return Object.entries(where).every(([key, clause]) => {
    if (key === 'AND') return (clause as Where[]).every((w) => matches(row, w));
    if (key === 'OR') return (clause as Where[]).some((w) => matches(row, w));
    const value = row[key] ?? null;
    if (clause === null || typeof clause !== 'object') return value === clause;
    const test = clause as {
      equals?: unknown;
      gte?: Date;
      in?: unknown[];
      lte?: Date;
      not?: unknown;
      path?: string[];
    };
    if (test.path) {
      const found = test.path.reduce<unknown>(
        (node, step) => (node as Where | undefined)?.[step],
        value,
      );
      if ('not' in test) return found !== undefined && found !== test.not;
      return test.equals === Prisma.AnyNull
        ? found === undefined || found === null
        : found === test.equals;
    }
    if (test.in) return test.in.includes(value);
    if ('not' in test) return value !== null && value !== test.not;
    return (
      value instanceof Date &&
      value >= (test.gte as Date) &&
      value <= (test.lte as Date)
    );
  });
}

describe('CronXReplyWatchService live posts (#14673)', () => {
  const recent = new Date(NOW.getTime() - 60 * 60 * 1000);
  const old = new Date(NOW.getTime() - 3 * X_REPLY_WATCH_WINDOW_MS);
  /** As publishing leaves a root post: the legacy status stays `draft`. */
  const live = (id: string, overrides: Where = {}) => ({
    ...post(id, 'a', `18000000000000001${id}`),
    isDeleted: false,
    platform: 'twitter',
    publicationDate: recent,
    publishedAt: recent,
    source: null,
    status: 'draft',
    targetExecutionState: 'published',
    targetSettings: null,
    visibility: 'public',
    ...overrides,
  });
  const capture = { extensionCapture: { version: 1 } };

  function watch(rows: ReturnType<typeof live>[]) {
    const context = setup();
    context.prisma.credential.findMany.mockResolvedValue([credential('a')]);
    context.prisma.post.findMany.mockImplementation(
      async ({ where }: { where: Where }) =>
        rows.filter((row) => matches(row, where)),
    );
    return context;
  }

  it('watches live public posts whatever their legacy status', async () => {
    const context = watch([
      live('10'),
      live('11', { visibility: null }),
      live('12', {
        status: 'public',
        targetExecutionState: null,
        visibility: null,
      }),
      live('13', { publishedAt: null }),
      live('14', { source: 'extension', targetSettings: capture }),
    ]);

    const [target] = await context.service.discoverTargets(NOW);

    expect(target?.posts.map(({ id }) => id)).toEqual([
      '10',
      '11',
      '12',
      '13',
      '14',
    ]);
  });

  it('leaves out posts that are not live, public and recent', async () => {
    const context = watch([
      live('20', { visibility: 'private' }),
      live('21', { visibility: 'unlisted' }),
      // A provider draft reads published but carries neither date.
      live('22', { publicationDate: null, publishedAt: null }),
      live('23', { targetExecutionState: 'scheduled' }),
      live('24', { publishedAt: old }),
      live('25', { publicationDate: old, publishedAt: null }),
      live('26', {
        source: 'extension',
        targetSettings: capture,
        visibility: null,
      }),
      live('27', { isDeleted: true }),
    ]);

    await expect(context.service.discoverTargets(NOW)).resolves.toEqual([]);
  });

  it('matches a reply to a live post that has no visibility set', async () => {
    const context = watch([live('30', { visibility: null })]);
    const reply = tweet('1800000000000000900', {
      inReplyToId: '1800000000000000130',
    });
    context.twitterService.listMentionsPage.mockResolvedValue({
      tweets: [reply],
    });

    await context.service.watchRecentPostReplies(NOW);

    expect(context.socialInboxService.ingestXPostReplies).toHaveBeenCalledWith(
      expect.anything(),
      {
        credentialId: 'a',
        replies: [{ post: expect.objectContaining({ id: '30' }), reply }],
      },
    );
  });
});

describe('CronXReplyWatchService', () => {
  let context: ReturnType<typeof setup>;

  beforeEach(() => {
    context = setup();
  });

  it('reads only posts published inside the window for connected X accounts', async () => {
    context.prisma.credential.findMany.mockResolvedValue([credential('a')]);

    await context.service.watchRecentPostReplies(NOW);

    expect(context.prisma.credential.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isConnected: true,
          isDeleted: false,
          platform: 'TWITTER',
        }),
      }),
    );
    expect(context.prisma.post.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          credentialId: { in: ['a'] },
          isDeleted: false,
          organizationId: { in: ['org-a'] },
        }),
      }),
    );
  });

  it('makes no X call for accounts without a post in the last 24 hours', async () => {
    context.prisma.credential.findMany.mockResolvedValue([
      credential('a'),
      credential('b'),
    ]);
    context.prisma.post.findMany.mockResolvedValue([]);

    const totals = await context.service.watchRecentPostReplies(NOW);

    expect(context.twitterService.listMentionsPage).not.toHaveBeenCalled();
    expect(totals.credentials).toBe(0);
  });

  it('skips the post query entirely when no X account is connected', async () => {
    await context.service.watchRecentPostReplies(NOW);

    expect(context.prisma.post.findMany).not.toHaveBeenCalled();
    expect(context.twitterService.listMentionsPage).not.toHaveBeenCalled();
  });

  it('makes exactly one mentions call per account with recent posts', async () => {
    context.prisma.credential.findMany.mockResolvedValue([
      credential('a'),
      credential('b'),
      credential('c'),
    ]);
    context.prisma.post.findMany.mockResolvedValue([
      post('p1', 'a', '1800000000000000100'),
      post('p2', 'a', '1800000000000000050'),
      post('p3', 'b', '1800000000000000200'),
    ]);
    context.cache.set(xReplyWatchCursorKey('b'), '1800000000000000300');

    await context.service.watchRecentPostReplies(NOW);

    expect(context.twitterService.listMentionsPage).toHaveBeenCalledTimes(2);
    // Floor is the oldest in-window post: a reply is always newer than it.
    expect(context.twitterService.listMentionsPage).toHaveBeenCalledWith(
      'org-a',
      'brand-a',
      { limit: 100, sinceId: '1800000000000000050' },
      'a',
    );
    // A stored cursor newer than the floor wins.
    expect(context.twitterService.listMentionsPage).toHaveBeenCalledWith(
      'org-b',
      'brand-b',
      { limit: 100, sinceId: '1800000000000000300' },
      'b',
    );
  });

  it('ignores posts that belong to another organization than the account', async () => {
    context.prisma.credential.findMany.mockResolvedValue([credential('a')]);
    context.prisma.post.findMany.mockResolvedValue([
      post('p1', 'a', '1800000000000000100', 'org-intruder'),
    ]);

    await context.service.watchRecentPostReplies(NOW);

    expect(context.twitterService.listMentionsPage).not.toHaveBeenCalled();
  });

  it('ingests only replies on recent posts, notifies once, and advances the cursor', async () => {
    context.prisma.credential.findMany.mockResolvedValue([credential('a')]);
    context.prisma.post.findMany.mockResolvedValue([
      post('p1', 'a', '1800000000000000100'),
      post('p2', 'a', '1800000000000000110'),
    ]);
    const direct = tweet('1800000000000000120', {
      conversationId: '1800000000000000100',
      inReplyToId: '1800000000000000100',
    });
    const inThread = tweet('1800000000000000130', {
      conversationId: '1800000000000000110',
      inReplyToId: '1800000000000000125',
    });
    const plainMention = tweet('1800000000000000140');
    const elsewhere = tweet('1800000000000000150', {
      conversationId: '1700000000000000000',
      inReplyToId: '1700000000000000000',
    });
    context.twitterService.listMentionsPage.mockResolvedValue({
      tweets: [elsewhere, plainMention, inThread, direct],
    });
    context.socialInboxService.ingestXPostReplies.mockResolvedValue({
      conversationsCreated: 2,
      createdMessages: [
        { conversationId: 'conv-p1', externalMessageId: direct.tweetId },
        { conversationId: 'conv-p2', externalMessageId: inThread.tweetId },
      ],
      messagesCreated: 2,
    });

    const totals = await context.service.watchRecentPostReplies(NOW);

    expect(context.socialInboxService.ingestXPostReplies).toHaveBeenCalledWith(
      { brandId: 'brand-a', organizationId: 'org-a', userId: 'user-a' },
      {
        credentialId: 'a',
        replies: [
          { post: expect.objectContaining({ id: 'p2' }), reply: inThread },
          { post: expect.objectContaining({ id: 'p1' }), reply: direct },
        ],
      },
    );
    expect(context.notifications.recordNewReplies).toHaveBeenCalledOnce();
    expect(context.notifications.recordNewReplies).toHaveBeenCalledWith({
      accountHandle: 'handle_a',
      brandId: 'brand-a',
      credentialId: 'a',
      newReplies: [
        { conversationId: 'conv-p1', externalMessageId: direct.tweetId },
        { conversationId: 'conv-p2', externalMessageId: inThread.tweetId },
      ],
      organizationId: 'org-a',
      platform: 'twitter',
    });
    // Filtered mentions were still paid for: the cursor moves past them.
    expect(context.cache.get(xReplyWatchCursorKey('a'))).toBe(
      elsewhere.tweetId,
    );
    expect(totals).toEqual(
      expect.objectContaining({
        credentials: 1,
        mentionsRead: 4,
        notified: 1,
        repliesCreated: 2,
        repliesMatched: 2,
      }),
    );
  });

  it('follows mention pages before advancing the cursor', async () => {
    context.prisma.credential.findMany.mockResolvedValue([credential('a')]);
    context.prisma.post.findMany.mockResolvedValue([
      post('p1', 'a', '1800000000000000100'),
    ]);
    const newest = tweet('1800000000000000300', {
      conversationId: '1800000000000000100',
      inReplyToId: '1800000000000000100',
    });
    const older = tweet('1800000000000000200', {
      conversationId: '1800000000000000100',
      inReplyToId: '1800000000000000100',
    });
    context.twitterService.listMentionsPage
      .mockResolvedValueOnce({ nextToken: 'page-2', tweets: [newest] })
      .mockResolvedValueOnce({ tweets: [older] });

    const totals = await context.service.watchRecentPostReplies(NOW);

    expect(context.twitterService.listMentionsPage).toHaveBeenCalledTimes(2);
    expect(context.twitterService.listMentionsPage).toHaveBeenLastCalledWith(
      'org-a',
      'brand-a',
      {
        limit: 100,
        paginationToken: 'page-2',
        sinceId: '1800000000000000100',
      },
      'a',
    );
    expect(totals.mentionsRead).toBe(2);
    expect(context.cache.get(xReplyWatchCursorKey('a'))).toBe(newest.tweetId);
  });

  it('keeps the cursor when the page cap leaves older mentions unread', async () => {
    context.prisma.credential.findMany.mockResolvedValue([credential('a')]);
    context.prisma.post.findMany.mockResolvedValue([
      post('p1', 'a', '1800000000000000100'),
    ]);
    context.cache.set(xReplyWatchCursorKey('a'), '1800000000000000150');
    context.twitterService.listMentionsPage.mockResolvedValue({
      nextToken: 'more',
      tweets: [tweet('1800000000000000900')],
    });

    await context.service.watchRecentPostReplies(NOW);

    expect(context.twitterService.listMentionsPage).toHaveBeenCalledTimes(
      X_REPLY_WATCH_MAX_PAGES,
    );
    expect(context.cache.get(xReplyWatchCursorKey('a'))).toBe(
      '1800000000000000150',
    );
    expect(context.logger.warn).toHaveBeenCalledOnce();
  });

  it('resumes mention pagination from the saved token instead of restarting after the page cap (release review finding)', async () => {
    context.prisma.credential.findMany.mockResolvedValue([credential('a')]);
    context.prisma.post.findMany.mockResolvedValue([
      post('p1', 'a', '1800000000000000100'),
    ]);
    // X pages newest first: the first tick's first page is the true newest
    // mention of the whole backlog, and each later page is older.
    context.twitterService.listMentionsPage
      .mockResolvedValueOnce({
        nextToken: 'page-2',
        tweets: [tweet('1800000000000000900')],
      })
      .mockResolvedValueOnce({
        nextToken: 'page-3',
        tweets: [tweet('1800000000000000800')],
      })
      .mockResolvedValueOnce({
        nextToken: 'page-4',
        tweets: [tweet('1800000000000000700')],
      })
      .mockResolvedValueOnce({
        nextToken: 'page-5',
        tweets: [tweet('1800000000000000600')],
      })
      .mockResolvedValueOnce({
        nextToken: 'page-6',
        tweets: [tweet('1800000000000000500')],
      });

    await context.service.watchRecentPostReplies(NOW);

    // Tick 1 hits the page cap with more pages remaining: the cursor must
    // not move, and the sequence's position must be saved for next tick.
    expect(context.twitterService.listMentionsPage).toHaveBeenCalledTimes(
      X_REPLY_WATCH_MAX_PAGES,
    );
    expect(context.cache.has(xReplyWatchCursorKey('a'))).toBe(false);
    expect(context.cache.get(xReplyWatchResumeKey('a'))).toEqual({
      newestSeenId: '1800000000000000900',
      paginationToken: 'page-6',
      sinceId: '1800000000000000100',
    });

    // Tick 2 drains the rest of the backlog in one more page.
    context.twitterService.listMentionsPage.mockResolvedValueOnce({
      tweets: [tweet('1800000000000000400')],
    });

    await context.service.watchRecentPostReplies(NOW);

    // The crucial assertion: tick 2 resumed from the saved page-6 token and
    // the *original* since_id, instead of restarting from page one with no
    // pagination token (which would re-read the same newest 500 mentions
    // forever and never reach anything past them).
    expect(context.twitterService.listMentionsPage).toHaveBeenCalledTimes(
      X_REPLY_WATCH_MAX_PAGES + 1,
    );
    expect(context.twitterService.listMentionsPage).toHaveBeenLastCalledWith(
      'org-a',
      'brand-a',
      {
        limit: 100,
        paginationToken: 'page-6',
        sinceId: '1800000000000000100',
      },
      'a',
    );
    // Once fully drained, the cursor advances to the newest mention ever
    // seen across the whole sequence (tick 1's first page) — not merely the
    // oldest page fetched in the final, draining tick.
    expect(context.cache.get(xReplyWatchCursorKey('a'))).toBe(
      '1800000000000000900',
    );
    expect(context.cache.has(xReplyWatchResumeKey('a'))).toBe(false);
  });

  it('does not advance the pagination position when reply ingestion fails, so the retry re-fetches the same batch (release review finding)', async () => {
    context.prisma.credential.findMany.mockResolvedValue([credential('a')]);
    context.prisma.post.findMany.mockResolvedValue([
      post('p1', 'a', '1800000000000000100'),
    ]);
    const reply = tweet('1800000000000000120', {
      conversationId: '1800000000000000100',
      inReplyToId: '1800000000000000100',
    });
    // Hits the page cap: this batch is never fully drained in tick 1.
    context.twitterService.listMentionsPage.mockResolvedValue({
      nextToken: 'more',
      tweets: [reply],
    });
    context.socialInboxService.ingestXPostReplies.mockRejectedValueOnce(
      new Error('db unavailable'),
    );

    const first = await context.service.watchRecentPostReplies(NOW);

    expect(first.failed).toBe(1);
    // The fetched pages were never durably ingested: saving a resume token
    // (or advancing the cursor) here would skip these exact replies forever
    // once the next sweep moves past them.
    expect(context.cache.has(xReplyWatchResumeKey('a'))).toBe(false);
    expect(context.cache.has(xReplyWatchCursorKey('a'))).toBe(false);
    expect(context.logger.error).toHaveBeenCalledWith(
      'X reply ingestion failed',
      expect.any(Error),
      expect.objectContaining({ credentialId: 'a' }),
    );

    context.twitterService.listMentionsPage.mockClear();
    context.socialInboxService.ingestXPostReplies.mockResolvedValueOnce({
      conversationsCreated: 1,
      createdMessages: [
        { conversationId: 'conv-p1', externalMessageId: reply.tweetId },
      ],
      messagesCreated: 1,
    });

    await context.service.watchRecentPostReplies(NOW);

    // The crucial assertion: the retry sweep re-fetches from page one with
    // no pagination token and the original since_id — it must not resume
    // from wherever the failed sweep's pagination happened to reach, which
    // would silently drop the un-ingested replies from that batch.
    expect(context.twitterService.listMentionsPage).toHaveBeenNthCalledWith(
      1,
      'org-a',
      'brand-a',
      { limit: 100, sinceId: '1800000000000000100' },
      'a',
    );
    expect(context.socialInboxService.ingestXPostReplies).toHaveBeenCalledTimes(
      2,
    );
  });

  it('retries a failed notification next tick without another X call', async () => {
    context.prisma.credential.findMany.mockResolvedValue([credential('a')]);
    context.prisma.post.findMany.mockResolvedValue([
      post('p1', 'a', '1800000000000000100'),
    ]);
    const reply = tweet('1800000000000000120', {
      conversationId: '1800000000000000100',
      inReplyToId: '1800000000000000100',
    });
    context.twitterService.listMentionsPage
      .mockResolvedValueOnce({ tweets: [reply] })
      .mockResolvedValueOnce({ tweets: [] });
    context.socialInboxService.ingestXPostReplies.mockResolvedValueOnce({
      conversationsCreated: 1,
      createdMessages: [
        { conversationId: 'conv-p1', externalMessageId: reply.tweetId },
      ],
      messagesCreated: 1,
    });
    context.notifications.recordNewReplies.mockRejectedValueOnce(
      new Error('db unavailable'),
    );

    const first = await context.service.watchRecentPostReplies(NOW);

    expect(first.notified).toBe(0);
    expect(context.cache.get(xReplyWatchPendingNotifyKey('a'))).toEqual([
      { conversationId: 'conv-p1', externalMessageId: reply.tweetId },
    ]);

    const second = await context.service.watchRecentPostReplies(NOW);

    expect(second.notified).toBe(1);
    expect(context.notifications.recordNewReplies).toHaveBeenLastCalledWith(
      expect.objectContaining({
        newReplies: [
          { conversationId: 'conv-p1', externalMessageId: reply.tweetId },
        ],
      }),
    );
    expect(context.cache.has(xReplyWatchPendingNotifyKey('a'))).toBe(false);
    expect(
      context.socialInboxService.ingestXPostReplies,
    ).toHaveBeenCalledOnce();
  });

  it('does not notify when every matched reply was already stored', async () => {
    context.prisma.credential.findMany.mockResolvedValue([credential('a')]);
    context.prisma.post.findMany.mockResolvedValue([
      post('p1', 'a', '1800000000000000100'),
    ]);
    context.twitterService.listMentionsPage.mockResolvedValue({
      tweets: [
        tweet('1800000000000000120', {
          conversationId: '1800000000000000100',
          inReplyToId: '1800000000000000100',
        }),
      ],
    });

    await context.service.watchRecentPostReplies(NOW);

    expect(
      context.socialInboxService.ingestXPostReplies,
    ).toHaveBeenCalledOnce();
    expect(context.notifications.recordNewReplies).not.toHaveBeenCalled();
  });

  it('backs off a rate-limited account and makes no call while backing off', async () => {
    context.prisma.credential.findMany.mockResolvedValue([credential('a')]);
    context.prisma.post.findMany.mockResolvedValue([
      post('p1', 'a', '1800000000000000100'),
    ]);
    context.twitterService.listMentionsPage.mockRejectedValue(
      Object.assign(new Error('Too Many Requests'), { code: 429 }),
    );

    const first = await context.service.watchRecentPostReplies(NOW);
    const second = await context.service.watchRecentPostReplies(NOW);

    expect(first.failed).toBe(1);
    expect(second.skipped).toBe(1);
    expect(context.twitterService.listMentionsPage).toHaveBeenCalledOnce();
    expect(context.cache.has(xReplyWatchBackoffKey('a'))).toBe(true);
    expect(context.cache.has(xReplyWatchCursorKey('a'))).toBe(false);
    expect(
      context.twitterService.handleAuthorizationError,
    ).not.toHaveBeenCalled();
  });

  it('backs off an account whose X credits are depleted', async () => {
    context.prisma.credential.findMany.mockResolvedValue([credential('a')]);
    context.prisma.post.findMany.mockResolvedValue([
      post('p1', 'a', '1800000000000000100'),
    ]);
    context.twitterService.listMentionsPage.mockRejectedValue(
      Object.assign(new Error('credits depleted'), { code: 402 }),
    );

    await context.service.watchRecentPostReplies(NOW);
    const second = await context.service.watchRecentPostReplies(NOW);

    expect(second.skipped).toBe(1);
    expect(context.twitterService.listMentionsPage).toHaveBeenCalledOnce();
  });

  it('backs off a tier or scope refusal for the whole window', async () => {
    context.prisma.credential.findMany.mockResolvedValue([credential('a')]);
    context.prisma.post.findMany.mockResolvedValue([
      post('p1', 'a', '1800000000000000100'),
    ]);
    context.twitterService.listMentionsPage.mockRejectedValue(
      Object.assign(new Error('client-not-enrolled'), { code: 403 }),
    );

    await context.service.watchRecentPostReplies(NOW);

    expect(context.cacheService.set).toHaveBeenCalledWith(
      xReplyWatchBackoffKey('a'),
      expect.any(Object),
      { ttl: X_REPLY_WATCH_WINDOW_MS / 1000 },
    );
  });

  it('hands authorization failures to the credential lifecycle', async () => {
    context.prisma.credential.findMany.mockResolvedValue([credential('a')]);
    context.prisma.post.findMany.mockResolvedValue([
      post('p1', 'a', '1800000000000000100'),
    ]);
    const error = Object.assign(new Error('Unauthorized'), { code: 401 });
    context.twitterService.listMentionsPage.mockRejectedValue(error);

    await context.service.watchRecentPostReplies(NOW);

    expect(
      context.twitterService.handleAuthorizationError,
    ).toHaveBeenCalledWith('a', error, 'CronXReplyWatchService');
    expect(context.cache.has(xReplyWatchBackoffKey('a'))).toBe(false);
  });

  it('does nothing while another sweep holds the lock', async () => {
    context.cacheService.acquireLock.mockResolvedValue(false);

    await context.service.watchRecentPostReplies(NOW);

    expect(context.cacheService.acquireLock).toHaveBeenCalledWith(
      X_REPLY_WATCH_LOCK_KEY,
      expect.any(Number),
    );
    expect(context.prisma.credential.findMany).not.toHaveBeenCalled();
    expect(context.cacheService.releaseLock).not.toHaveBeenCalled();
  });
});

describe('matchRepliesToPosts', () => {
  it('drops non-replies and replies to unrelated tweets', () => {
    const posts = [
      {
        brandId: 'brand-a',
        description: 'post',
        externalId: '100',
        id: 'p1',
        label: null,
        url: null,
      },
    ];

    expect(
      matchRepliesToPosts(
        [
          tweet('101', { conversationId: '100', inReplyToId: '100' }),
          tweet('102'),
          tweet('103', { conversationId: '50', inReplyToId: '50' }),
        ],
        posts,
      ).map(({ reply }) => reply.tweetId),
    ).toEqual(['101']);
  });
});
