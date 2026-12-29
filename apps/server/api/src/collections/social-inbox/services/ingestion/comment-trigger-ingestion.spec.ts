import {
  isAccountOwnComment,
  queueSocialCommentTrigger,
} from '@api/collections/social-inbox/services/ingestion/comment-trigger-ingestion';
import {
  createInboxWorld,
  INBOUND_COMMENT,
  INBOX_NOW,
} from '@api/collections/social-inbox/services/ingestion/inbox-ingestion.world.testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const CLAIM_TIMEOUT_MS = 5 * 60 * 1000;
const refuse = () => {
  throw new Error('queue unavailable');
};

beforeEach(() => {
  vi.useFakeTimers({ now: INBOX_NOW, toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('comment workflow trigger', () => {
  it('starts a workflow with who wrote what, where and when', async () => {
    const world = createInboxWorld();
    await world.receive();

    const [conversation] = world.conversations;
    const [message] = world.messages;
    const jobId = `social-comment-trigger-org-1-${message.id}`;
    expect(world.jobs).toEqual([
      {
        event: {
          data: {
            authorId: 'author-1',
            authorUsername: 'author',
            brandId: 'brand-1',
            commentedAt: '2026-10-01T10:00:00.000Z',
            commentId: 'comment-1',
            contentId: 'video-1',
            contentUrl: 'https://example.com/video-1',
            conversationId: conversation.id,
            credentialId: 'credential-1',
            externalMessageId: 'comment-1',
            externalParentId: 'parent-1',
            messageId: message.id,
            parentId: 'parent-1',
            platform: 'youtube',
            postId: 'parent-1',
            postUrl: 'https://example.com/video-1',
            sourceContentId: 'video-1',
            text: 'Hello world',
          },
          organizationId: 'org-1',
          platform: 'youtube',
          type: 'commentTrigger',
          userId: 'user-1',
        },
        jobId,
      },
    ]);
    expect(message).toMatchObject({
      workflowTriggerAttemptedAt: INBOX_NOW,
      workflowTriggerError: null,
      workflowTriggerJobId: jobId,
      workflowTriggerQueuedAt: INBOX_NOW,
      workflowTriggerStatus: 'queued',
    });
    expect(conversation).toMatchObject({
      automationState: 'manual',
      metadata: {
        lastWorkflowTriggeredAt: INBOX_NOW.toISOString(),
        lastWorkflowTriggerJobId: jobId,
      },
    });
  });

  it('targets the comment itself and the author name when there is no more', async () => {
    const world = createInboxWorld();
    await world.receive({
      externalParentId: undefined,
      participantHandle: undefined,
      participantName: 'Ann Author',
    });

    expect(world.jobs[0].event.data).toMatchObject({
      authorUsername: 'Ann Author',
      postId: 'comment-1',
    });
  });

  it('stores the comment when workflows cannot run here', async () => {
    const world = createInboxWorld();
    world.hasWorkflowQueue = false;
    const message = await world.receive();

    expect(message.workflowTriggerStatus ?? null).toBeNull();
    expect(world.conversations[0].metadata).toEqual({});
  });

  it('starts nothing without a user to run it for', async () => {
    const world = createInboxWorld();
    const message = await world.receive({ userId: undefined });

    expect(world.jobs).toEqual([]);
    expect(message.workflowTriggerStatus ?? null).toBeNull();
  });

  it('runs for the user stored with the comment when a sync names none', async () => {
    const world = createInboxWorld();
    world.store({ userId: 'first-user' });
    await world.receive({ userId: undefined });

    expect(world.jobs.map(({ event }) => event.userId)).toEqual(['first-user']);
  });

  it('runs for the user of the sync before the one stored with the comment', async () => {
    const world = createInboxWorld();
    world.store({ userId: 'first-user' });
    await world.receive();

    expect(world.jobs.map(({ event }) => event.userId)).toEqual(['user-1']);
  });

  it.each([
    ['its own account', { participantExternalId: 'account-1' }],
    [
      'its own LinkedIn account',
      { participantExternalId: 'urn:li:person:account-1' },
    ],
    ["another brand's account", { participantExternalId: 'account-2' }],
    ["another brand's handle", { participantHandle: '@Sister' }],
  ])('never answers a comment by %s', async (_author, changes) => {
    const world = createInboxWorld();
    world.connect({ externalHandle: 'sister', externalId: 'account-2' });
    const message = await world.receive(changes);

    expect(world.jobs).toEqual([]);
    expect(message.direction).toBe('inbound');
    expect(message.workflowTriggerStatus ?? null).toBeNull();
    expect(world.conversations[0].unreadCount).toBe(1);
  });

  it.each([
    ['disconnected', { isConnected: false }],
    ['deleted', { isDeleted: true }],
    ["another organization's", { organizationId: 'org-2' }],
    ["another platform's", { platform: 'TWITTER' }],
  ])('answers a comment by a %s account', async (_kind, account) => {
    const world = createInboxWorld();
    world.connect({ externalId: 'author-1', ...account });
    await world.receive();

    expect(world.jobs).toHaveLength(1);
  });

  it('keeps a refused start visible and starts it on the next sync', async () => {
    const world = createInboxWorld();
    world.onAdd = refuse;
    await world.receive({ metadata: { note: 'keep' } });

    const [conversation] = world.conversations;
    const [message] = world.messages;
    expect(message).toMatchObject({
      workflowTriggerError: 'queue unavailable',
      workflowTriggerStatus: 'failed',
    });
    expect(conversation).toMatchObject({
      automationState: 'failed',
      metadata: {
        note: 'keep',
        workflowTriggerError: 'queue unavailable',
        workflowTriggerFailedAt: INBOX_NOW.toISOString(),
      },
    });

    world.onAdd = () => {};
    await world.receive();

    expect(world.jobs).toHaveLength(1);
    expect(message).toMatchObject({
      workflowTriggerError: null,
      workflowTriggerStatus: 'queued',
    });
    expect(conversation).toMatchObject({
      automationState: 'manual',
      metadata: {
        note: 'keep',
        workflowTriggerError: null,
        workflowTriggerFailedAt: null,
      },
      unreadCount: 1,
    });
  });

  it('leaves a thread failed when something else made it fail', async () => {
    const world = createInboxWorld();
    world.store(
      { userId: 'user-1' },
      { automationState: 'failed', metadata: { note: 'keep' } },
    );
    await world.receive();

    expect(world.jobs).toHaveLength(1);
    expect(world.conversations[0]).toMatchObject({
      automationState: 'failed',
      metadata: { note: 'keep' },
    });
  });

  it('starts one workflow for a comment several syncs bring at once', async () => {
    const world = createInboxWorld();
    await Promise.all([world.receive(), world.receive(), world.receive()]);
    await world.receive();

    expect(world.jobs).toHaveLength(1);
  });

  it.each([
    ['waits for', CLAIM_TIMEOUT_MS, 0],
    ['takes over from', CLAIM_TIMEOUT_MS + 1, 1],
  ])(
    '%s a sync that began to start it %d ms ago',
    async (_verb, age, started) => {
      const world = createInboxWorld();
      world.store({
        workflowTriggerAttemptedAt: new Date(INBOX_NOW.getTime() - age),
        workflowTriggerStatus: 'enqueueing',
      });
      await world.receive();

      expect(world.jobs).toHaveLength(started);
    },
  );

  it.each([
    ['accepts', () => {}],
    ['refuses', refuse],
  ])(
    'leaves the outcome to a newer attempt when the queue %s late',
    async (_verb, answer) => {
      const world = createInboxWorld();
      const newer = new Date(INBOX_NOW.getTime() + CLAIM_TIMEOUT_MS + 1);
      world.onAdd = () => {
        world.messages[0].workflowTriggerAttemptedAt = newer;
        answer();
      };
      await world.receive();

      expect(world.messages[0]).toMatchObject({
        workflowTriggerAttemptedAt: newer,
        workflowTriggerError: null,
        workflowTriggerStatus: 'enqueueing',
      });
      expect(world.conversations[0].automationState).toBe('manual');
      expect(world.conversations[0].metadata).toEqual({});
    },
  );

  it.each([
    ['accepts', () => {}],
    ['refuses', refuse],
  ])(
    'leaves a thread deleted while the queue %s the start',
    async (_verb, answer) => {
      const world = createInboxWorld();
      world.onAdd = () => {
        world.conversations[0].isDeleted = true;
        answer();
      };
      await world.receive();

      expect(world.conversations[0].automationState).toBe('manual');
      expect(world.conversations[0].metadata).toEqual({});
    },
  );

  it('does not call a queued start failed when saving it fails', async () => {
    const world = createInboxWorld();
    world.before.set('socialConversation.findFirst', () => {
      world.before.set('socialConversation.findFirst', () => {
        throw new Error('database unavailable');
      });
    });
    await expect(world.receive()).rejects.toThrow('database unavailable');

    const [conversation] = world.conversations;
    const [message] = world.messages;
    expect(message).toMatchObject({
      workflowTriggerError: null,
      workflowTriggerStatus: 'enqueueing',
    });
    expect(conversation.automationState).toBe('manual');

    // The same job id, so a queue that still holds the first adds nothing.
    vi.setSystemTime(INBOX_NOW.getTime() + CLAIM_TIMEOUT_MS + 1);
    await world.receive();
    expect(message.workflowTriggerStatus).toBe('queued');
    expect(new Set(world.jobs.map(({ jobId }) => jobId)).size).toBe(1);
  });

  it.each([
    ['its own comment', { accountExternalId: 'author-1' }, {}],
    ['another organization', { organizationId: 'org-2' }, {}],
    ['another thread', {}, { conversationId: 'elsewhere' }],
    ['a deleted comment', {}, { isDeleted: true }],
  ])('starts nothing for %s', async (_case, changes, stored) => {
    const world = createInboxWorld();
    const message = world.store({ userId: 'user-1', ...stored });
    const before = structuredClone(message);
    const [conversation] = world.conversations;
    await queueSocialCommentTrigger(
      { ...INBOUND_COMMENT, ...changes },
      { body: 'Stored first', id: String(message.id), userId: 'user-1' },
      { id: String(conversation.id), platform: 'youtube' },
      { prisma: world.prisma, queueService: world.queue },
    );

    expect(world.jobs).toEqual([]);
    expect(message).toEqual(before);
  });
});

describe('isAccountOwnComment', () => {
  it.each([
    ['UC-channel', 'UC-channel', true],
    ['urn:li:person:abc', 'abc', true],
    ['urn:li:organization:42', '42', true],
    ['fan-1', 'UC-channel', false],
    ['urn:li:person:abcd', 'bcd', false],
    ['fan-1', undefined, false],
    [undefined, 'UC-channel', false],
  ])(
    'author %s, account %s → %s',
    (participantExternalId, accountExternalId, isOwn) => {
      expect(
        isAccountOwnComment({ accountExternalId, participantExternalId }),
      ).toBe(isOwn);
    },
  );
});
