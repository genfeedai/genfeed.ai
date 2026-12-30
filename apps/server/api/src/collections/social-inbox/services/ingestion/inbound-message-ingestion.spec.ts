import {
  accountFieldsFromCredential,
  toXPostReplyItem,
} from '@api/collections/social-inbox/services/ingestion/inbound-message-ingestion';
import {
  createInboxWorld,
  INBOUND_COMMENT,
  INBOX_NOW,
} from '@api/collections/social-inbox/services/ingestion/inbox-ingestion.world.testing';
import { BadRequestException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const DAY_MS = 24 * 60 * 60 * 1000;
const at = (iso: string) => new Date(iso);

beforeEach(() => {
  vi.useFakeTimers({ now: INBOX_NOW, toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('inbound message ingestion', () => {
  it('stores a clean comment in a new unread thread, then tells open inboxes', async () => {
    const world = createInboxWorld();
    const message = await world.receive({
      accountName: 'a'.repeat(400),
      metadata: { source: 'synthetic' },
      sourceContentTitle: 't'.repeat(600),
    });

    const [conversation] = world.conversations;
    expect(world.conversations).toHaveLength(1);
    expect(conversation).toMatchObject({
      accountExternalId: 'account-1',
      accountName: 'a'.repeat(280),
      availability: { canPostReply: true, canSendDm: false },
      brandId: 'brand-1',
      externalConversationId: 'thread-1',
      inboundSequence: 1,
      isInboxVisible: true,
      lastInboundAt: INBOUND_COMMENT.createdAt,
      latestMessageAt: INBOUND_COMMENT.createdAt,
      latestMessageText: 'Hello world',
      metadata: { source: 'synthetic' },
      organizationId: 'org-1',
      participantHandle: 'author',
      platform: 'youtube',
      sourceContentTitle: `${'t'.repeat(499)}…`,
      status: 'open',
      unreadCount: 1,
      userId: 'user-1',
    });
    expect(world.messages).toHaveLength(1);
    expect(message).toMatchObject({
      body: 'Hello world',
      conversationId: conversation.id,
      createdAt: INBOUND_COMMENT.createdAt,
      direction: 'inbound',
      externalMessageId: 'comment-1',
      isInboxVisible: true,
      messageType: 'comment',
      metadata: { source: 'synthetic' },
      organizationId: 'org-1',
      origin: 'SYNC',
      platform: 'youtube',
      publishedAt: INBOUND_COMMENT.createdAt,
      senderExternalId: 'author-1',
      senderHandle: 'author',
      status: 'received',
      workflowTriggerStatus: 'pending',
    });
    const payload = {
      conversationId: conversation.id,
      kind: 'message-created',
    };
    // The workflow is already queued when the inbox refreshes.
    expect(world.notices).toEqual([
      { jobs: 1, path: '/social-inbox/org-1', payload },
      { jobs: 1, path: expect.stringContaining(`${conversation.id}`), payload },
    ]);
  });

  it('cuts a long excerpt without splitting an emoji', async () => {
    const world = createInboxWorld();
    await world.receive({
      sourceContentTitle: `${'t'.repeat(498)}🔥${'t'.repeat(20)}`,
    });

    expect(world.conversations[0]?.sourceContentTitle).toBe(
      `${'t'.repeat(498)}🔥…`,
    );
  });

  it('drops a flag emoji whole when the cut lands inside it', async () => {
    const world = createInboxWorld();
    await world.receive({
      sourceContentTitle: `${'t'.repeat(498)}🇺🇸${'t'.repeat(20)}`,
    });

    expect(world.conversations[0]?.sourceContentTitle).toBe(
      `${'t'.repeat(498)}…`,
    );
  });

  it('stores a literal escape sequence in a post as written', async () => {
    const world = createInboxWorld();
    await world.receive({ sourceContentTitle: 'Code: \\ud83d' });

    expect(world.conversations[0]?.sourceContentTitle).toBe('Code: \\ud83d');
  });

  it('stores a direct message as one', async () => {
    const world = createInboxWorld();
    const message = await world.receive({
      conversationType: 'dm',
      platform: 'instagram',
    });

    expect(message.messageType).toBe('dm');
  });

  it('stores nothing for a comment without text', async () => {
    const world = createInboxWorld();
    await expect(world.receive({ body: '<p> </p>' })).rejects.toThrow(
      BadRequestException,
    );

    expect(world.conversations).toEqual([]);
    expect(world.messages).toEqual([]);
  });

  it('stores nothing when it cannot tell who wrote the comment', async () => {
    const world = createInboxWorld();
    world.before.set('credential.findMany', () => {
      throw new Error('no database');
    });
    await expect(world.receive()).rejects.toThrow('no database');

    // Still unknown, so the next sync brings it back.
    expect(world.conversations).toEqual([]);
    expect(world.messages).toEqual([]);
    await world.receive();
    expect(world.messages).toHaveLength(1);
    expect(world.jobs).toHaveLength(1);
  });

  it('counts a comment once, however often a sync brings it', async () => {
    const world = createInboxWorld();
    const first = await world.receive();
    const second = await world.receive({ body: 'Changed' });

    expect(second).toMatchObject({ body: 'Hello world', id: first.id });
    expect(world.messages).toHaveLength(1);
    expect(world.conversations[0]).toMatchObject({
      inboundSequence: 1,
      latestMessageText: 'Hello world',
      unreadCount: 1,
    });
    expect(world.notices).toHaveLength(2);
  });

  it('keeps the same comment of two organizations apart', async () => {
    const world = createInboxWorld();
    world.store({ organizationId: 'org-2' }, { organizationId: 'org-2' });
    const message = await world.receive();

    expect(world.messages).toHaveLength(2);
    expect(world.conversations).toHaveLength(2);
    expect(message.organizationId).toBe('org-1');
    expect(world.conversations[0].unreadCount).toBe(0);
  });

  it.each([
    ['the brand', { brandId: 'brand-1' }],
    ['no brand', { brandId: null }],
    [
      'another brand on the same account',
      { brandId: 'brand-2', credentialId: 'credential-1' },
    ],
  ])(
    'leaves a reply sent for %s as it is when a sync reads it back',
    async (_sender, stored) => {
      const world = createInboxWorld();
      world.connect({ externalId: 'account-1', id: 'credential-1' });
      const own = world.store(
        { ...stored, direction: 'outbound' },
        { isInboxVisible: false },
      );
      const message = await world.receive();

      expect(message.id).toBe(own.id);
      expect(world.messages).toHaveLength(1);
      expect(world.conversations).toHaveLength(1);
      expect(world.conversations[0]).toMatchObject({
        isInboxVisible: false,
        unreadCount: 0,
      });
      expect(world.jobs).toEqual([]);
      expect(world.notices).toEqual([]);
    },
  );

  it("receives another brand's reply as a comment of its own", async () => {
    const world = createInboxWorld();
    world.store(
      { brandId: 'brand-2', direction: 'outbound' },
      { brandId: 'brand-2', isInboxVisible: false },
    );
    const received = await world.receive();

    expect(received).toMatchObject({
      brandId: 'brand-1',
      direction: 'inbound',
    });
    expect(world.jobs).toHaveLength(1);
  });

  it('finds the reply a brand sent before the copy another brand received', async () => {
    const world = createInboxWorld();
    await world.receive();
    const sent = world.store(
      { brandId: 'brand-2', direction: 'outbound' },
      { brandId: 'brand-2', isInboxVisible: false },
    );
    const own = await world.receive({
      accountExternalId: 'account-2',
      brandId: 'brand-2',
    });

    expect(own.id).toBe(sent.id);
  });

  it('counts an observed comment once when several syncs bring it to the brand', async () => {
    const world = createInboxWorld();
    const observed = world.store(
      { direction: 'observed', isInboxVisible: false },
      { isInboxVisible: false },
    );
    const received = await Promise.all([
      world.receive(),
      world.receive(),
      world.receive(),
    ]);

    expect(received.map(({ id }) => id)).toEqual(Array(3).fill(observed.id));
    expect(world.messages).toHaveLength(1);
    expect(observed).toMatchObject({
      body: 'Hello world',
      direction: 'inbound',
      isInboxVisible: true,
    });
    expect(world.conversations).toHaveLength(1);
    expect(world.conversations[0]).toMatchObject({
      isInboxVisible: true,
      participantHandle: 'author',
      unreadCount: 1,
    });
    expect(world.jobs).toHaveLength(1);
    expect(world.notices).toHaveLength(2);
  });

  it('counts a new comment once when several syncs bring it together', async () => {
    const world = createInboxWorld();
    const received = await Promise.all([
      world.receive(),
      world.receive(),
      world.receive(),
    ]);

    expect(new Set(received.map(({ id }) => id)).size).toBe(1);
    expect(world.messages).toHaveLength(1);
    expect(world.conversations).toHaveLength(1);
    expect(world.conversations[0].unreadCount).toBe(1);
    expect(world.notices).toHaveLength(2);
  });

  it('starts the workflow for a comment another sync stored first but could not start', async () => {
    const world = createInboxWorld();
    world.before.set('socialConversation.create', () => {
      world.store({ workflowTriggerStatus: 'failed' });
    });
    const message = await world.receive();

    expect(world.messages.map(({ id }) => id)).toEqual([message.id]);
    expect(world.conversations).toHaveLength(1);
    expect(world.conversations[0].unreadCount).toBe(0);
    expect(world.jobs).toHaveLength(1);
    expect(world.notices).toEqual([]);
  });

  it.each([
    ['socialMessage', 'P2002'],
    ['socialMessage', 'P2025'],
    ['socialConversation', 'P2002'],
    ['socialConversation', 'P2025'],
  ])(
    'reports a %s the database refuses (%s) when no other sync stored it',
    async (table, code) => {
      const world = createInboxWorld();
      const error = Object.assign(new Error('create failed'), { code });
      world.before.set(`${table}.create`, () => {
        throw error;
      });
      await expect(world.receive()).rejects.toBe(error);

      expect(world.messages).toEqual([]);
      expect(world.jobs).toEqual([]);
      expect(world.notices).toEqual([]);
    },
  );

  it('counts an older comment without replacing the newer preview', async () => {
    const world = createInboxWorld();
    await world.receive({ body: 'Newest' });
    const earlier = at('2026-10-01T09:00:00Z');
    await world.receive({
      body: 'Earlier',
      createdAt: earlier,
      externalMessageId: 'comment-0',
    });

    expect(world.conversations).toHaveLength(1);
    expect(world.conversations[0]).toMatchObject({
      inboundSequence: 2,
      lastInboundAt: INBOUND_COMMENT.createdAt,
      latestMessageAt: INBOUND_COMMENT.createdAt,
      latestMessageText: 'Newest',
      unreadCount: 2,
    });

    const later = at('2026-10-01T10:04:00Z');
    await world.receive({
      body: 'Later',
      createdAt: later,
      externalMessageId: 'comment-2',
    });
    expect(world.conversations[0]).toMatchObject({
      lastInboundAt: later,
      latestMessageAt: later,
      latestMessageText: 'Later',
      unreadCount: 3,
    });
  });

  it.each([
    ['a day old', { createdAt: new Date(INBOX_NOW.getTime() - DAY_MS) }, 1],
    [
      'older than a day',
      { createdAt: new Date(INBOX_NOW.getTime() - DAY_MS - 1) },
      0,
    ],
    ['already read on the platform', { isReadOnPlatform: true }, 0],
  ])(
    'treats a comment that is %s as unread or not, and reopens its archived thread only then',
    async (_case, changes, unread) => {
      const world = createInboxWorld();
      world.store(
        { externalMessageId: 'comment-0' },
        { latestMessageAt: at('2026-09-01T00:00:00Z'), status: 'archived' },
      );
      await world.receive(changes);

      expect(world.conversations).toHaveLength(1);
      expect(world.conversations[0]).toMatchObject({
        inboundSequence: unread,
        latestMessageText: 'Hello world',
        status: unread ? 'open' : 'archived',
        unreadCount: unread,
      });
    },
  );

  it('leaves other threads alone', async () => {
    const world = createInboxWorld();
    world.store(
      { externalMessageId: 'comment-0' },
      { externalConversationId: 'thread-0', status: 'archived' },
    );
    const before = structuredClone(world.conversations[0]);
    await world.receive();

    expect(world.conversations[0]).toEqual(before);
    expect(world.conversations[1].unreadCount).toBe(1);
  });
});

describe('inbound account and X reply mapping', () => {
  it('preserves nullish fallbacks and empty account fields', () => {
    expect(
      accountFieldsFromCredential(
        {
          externalHandle: '',
          externalName: '',
          userId: '',
          username: 'fallback',
        },
        'fallback-user',
      ),
    ).toEqual({
      accountExternalId: undefined,
      accountHandle: '',
      accountName: '',
      userId: '',
    });
    expect(
      accountFieldsFromCredential(
        { label: 'Account', username: 'handle' },
        'fallback-user',
      ),
    ).toEqual({
      accountExternalId: undefined,
      accountHandle: 'handle',
      accountName: 'Account',
      userId: 'fallback-user',
    });
  });

  it('keeps the reply target, identity and source fallbacks intact', () => {
    const item = toXPostReplyItem(
      { externalId: 'account-1', id: 'credential-1' },
      { organizationId: 'org-1', userId: 'scope-user' },
      {
        brandId: 'brand-1',
        description: 'd'.repeat(150),
        externalId: 'post-external-1',
        id: 'post-1',
        label: null,
        url: null,
      },
      {
        authorUsername: 'author',
        conversationId: 'thread-1',
        createdAt: new Date(),
        inReplyToId: 'parent-1',
        text: 'Reply',
        tweetId: 'reply-1',
      },
    );
    expect(item).toMatchObject({
      input: {
        accountExternalId: 'account-1',
        credentialId: 'credential-1',
        externalConversationId: 'thread-1',
        externalParentId: 'reply-1',
        externalParentMessageId: 'parent-1',
        organizationId: 'org-1',
        participantName: 'author',
        postId: 'post-1',
        sourceContentTitle: 'd'.repeat(150),
        sourceContentUrl: 'https://x.com/i/status/post-external-1',
        userId: 'scope-user',
      },
      messageId: 'reply-1',
      threadId: 'thread-1',
    });
  });
});
