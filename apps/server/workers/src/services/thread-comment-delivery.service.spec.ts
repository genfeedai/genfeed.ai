import { XPostingBillingGate } from '@api/common/subscriptions/x-posting-billing-gate.service';
import {
  createInMemoryPrisma,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  PostCategory,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { createPostTables } from '@workers/services/recurring-posts.testing';
import { ScheduledPostSweepLockService } from '@workers/services/scheduled-post-sweep-lock.service';
import { ScheduledPostXBilling } from '@workers/services/scheduled-post-x-billing';
import { ThreadCommentDeliveryService } from '@workers/services/thread-comment-delivery.service';

vi.mock('@api/shared/utils/link-preview/link-preview.util', () => ({
  resolveLinkPreview: async () => null,
}));

const LOCK = 'genfeed:lock:thread-comment-sweep';
const SHORTENED_TEXT = /^Read https:\/\/(?!example\.com)\S+\/[\w-]{8}$/;
const MINUTE = 60_000;
const { FAILED, PUBLISHED, SCHEDULED } = TargetExecutionState;
const ago = (ms: number) => new Date(Date.now() - ms);

type Sent = { id: string; text: string; to: string };

/**
 * A live post with parked comments. The sweep, its lock, the link shortener and
 * the X billing are real; the platform, the wallet and Redis are fakes that
 * keep what they receive.
 */
function createWorld(parent: Row = {}) {
  const tables = createPostTables();
  const locks = new Map<string, string>();
  const sent: Sent[] = [];
  const charges: Row[] = [];
  const world = {
    balance: 1000,
    canPublishComments: true,
    onPublish: (_child: Row): void => {},
    onQuery: (_statement: string): void => {},
  };
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      onQuery: (statement) => world.onQuery(statement),
    }) as object,
  );
  tables.insert('credential', { id: 'cred-1', organizationId: 'org-1' });
  tables.insert('organization', { id: 'org-1' });
  tables.insert('post', {
    brandId: 'brand-1',
    category: PostCategory.TEXT,
    credentialId: 'cred-1',
    description: 'Parent caption',
    externalId: 'parent-external-1',
    id: 'post-1',
    organizationId: 'org-1',
    parentId: null,
    platform: CredentialPlatform.TWITTER,
    publicationDate: ago(20 * MINUTE),
    publishedAt: ago(20 * MINUTE),
    targetExecutionState: PUBLISHED,
    targetSettings: {},
    userId: 'user-1',
    ...parent,
  });
  const store = (table: string) => ({
    findOne: async (where: Row) =>
      tables
        .table(table)
        .find((row) =>
          Object.entries(where).every(([key, value]) => row[key] === value),
        ) ?? null,
  });
  const redis = {
    eval: async (script: string, _keys: number, key: string, token: string) => {
      if (locks.get(key) !== token) return 0;
      if (script.includes('DEL')) locks.delete(key);
      return 1;
    },
    set: async (key: string, token: string) => {
      if (locks.has(key)) return null;
      locks.set(key, token);
      return 'OK';
    },
  };
  const publisher = {
    publishThreadChildren: async (
      _context: Row,
      children: Row[],
      to: string,
    ) => {
      for (const child of children) {
        world.onPublish(child);
        const id = String(child.id);
        sent.push({ id, text: String(child.description), to });
        const stored = tables.table('post').find((row) => row.id === id);
        Object.assign(stored ?? {}, {
          externalId: `${id}-external`,
          targetExecutionState: PUBLISHED,
        });
      }
    },
  };
  const logger = createMockLogger();
  const wallet = {
    getOrganizationCreditsBalance: async () => world.balance,
    deductCreditsFromOrganization: async (
      organizationId: string,
      userId: string,
      amount: number,
      _description: string,
      _source: string,
      { idempotencyKey }: Row,
    ) => {
      charges.push({ amount, idempotencyKey, organizationId, userId });
    },
  } as never;
  const service = new ThreadCommentDeliveryService(
    logger,
    prisma,
    store('organization') as never,
    store('credential') as never,
    {
      getPublisher: () => ({
        ...publisher,
        supportsThreads: world.canPublishComments,
      }),
    } as never,
    new ScheduledPostSweepLockService(
      { getPublisher: () => redis } as never,
      logger,
    ),
    new ScheduledPostXBilling(
      logger,
      new XPostingBillingGate(wallet),
      wallet,
      prisma,
      { get: () => 'https://app.genfeed.ai' } as never,
    ),
  );
  return Object.assign(world, {
    /** A comment that waited ten minutes and is due now. */
    addComment: (id: string, columns: Row = {}) =>
      tables.insert('post', {
        category: PostCategory.TEXT,
        description: `Text of ${id}`,
        externalId: null,
        id,
        lastAttemptAt: null,
        order: 1,
        organizationId: 'org-1',
        parentId: 'post-1',
        retryCount: 0,
        scheduledDate: ago(MINUTE),
        targetExecutionState: SCHEDULED,
        threadDelayMinutes: 10,
        ...columns,
      }),
    charges,
    locks,
    sent,
    sweep: () => service.publishDueThreadComments(),
  });
}

describe('ThreadCommentDeliveryService', () => {
  it.each([
    ['is due', {}, {}, true],
    ['is not due yet', { scheduledDate: ago(-MINUTE) }, {}, false],
    ['was deleted', { isDeleted: true }, {}, false],
    ['was unscheduled', { targetExecutionState: 'draft' }, {}, false],
    ['was tried a moment ago', { lastAttemptAt: ago(1000) }, {}, false],
    // The publish worker sends these together with the parent.
    ['has no delay and was never tried', { threadDelayMinutes: 0 }, {}, false],
    [
      'has no delay and was refused for now',
      { retryCount: 1, threadDelayMinutes: null },
      {},
      true,
    ],
    ['has a parent that is not live', {}, { externalId: null }, false],
    ['has a deleted parent', {}, { isDeleted: true }, false],
    [
      'has a parent the platform holds as a draft',
      {},
      { publicationDate: null, publishedAt: null },
      false,
    ],
    ['belongs to another organization', { organizationId: 'org-2' }, {}, false],
  ])('a comment that %s goes out: %o %o %s', async (_, own, parent, isSent) => {
    const world = createWorld(parent);
    world.addComment('reply-1', own);

    await world.sweep();

    expect(world.sent.map(({ id }) => id)).toEqual(isSent ? ['reply-1'] : []);
  });

  it('chains X replies in order and hangs LinkedIn comments on the post', async () => {
    const x = createWorld();
    const linkedIn = createWorld({ platform: CredentialPlatform.LINKEDIN });
    for (const world of [x, linkedIn]) {
      world.addComment('reply-2', { order: 2 });
      world.addComment('reply-1', { order: 1 });
      await world.sweep();
    }

    expect(x.sent.map(({ id, to }) => [id, to])).toEqual([
      ['reply-1', 'parent-external-1'],
      ['reply-2', 'reply-1-external'],
    ]);
    expect(linkedIn.sent.map(({ id, to }) => [id, to])).toEqual([
      ['reply-1', 'parent-external-1'],
      ['reply-2', 'parent-external-1'],
    ]);
  });

  it('holds a comment back while an earlier one still waits', async () => {
    const world = createWorld();
    world.addComment('reply-1', { order: 1, scheduledDate: ago(-MINUTE) });
    world.addComment('reply-2', { order: 2 });

    await world.sweep();

    expect(world.sent).toEqual([]);
  });

  it('sends a shortened link and leaves the saved text alone', async () => {
    const world = createWorld();
    const text = 'Read https://example.com/p';
    const comment = world.addComment('reply-1', { description: text });

    await world.sweep();

    expect(world.sent[0].text).toMatch(SHORTENED_TEXT);
    expect(comment.description).toBe(text);
  });

  it('charges only the X comments that were sent', async () => {
    const x = createWorld();
    const refused = createWorld();
    const linkedIn = createWorld({ platform: CredentialPlatform.LINKEDIN });
    refused.onPublish = () => {
      throw new Error('provider down');
    };
    for (const world of [x, refused, linkedIn]) {
      world.addComment('reply-1');
      await world.sweep();
    }

    expect(x.charges).toEqual([
      {
        amount: 3,
        idempotencyKey: 'x-post-publish:reply-1',
        organizationId: 'org-1',
        userId: 'user-1',
      },
    ]);
    expect(refused.charges).toEqual([]);
    expect(linkedIn.charges).toEqual([]);
  });

  it.each([
    [
      'the channel cannot publish comments',
      false,
      {},
      'twitter cannot publish comments',
    ],
    [
      'its parent is a breakout thread',
      true,
      { breakoutOutputId: 'output-1' },
      'Breakout thread comments publish with their parent and cannot be delayed',
    ],
    [
      'its parent has no channel',
      true,
      { credentialId: null },
      'Parent post has no channel',
    ],
  ])(
    'fails a comment when %s',
    async (_, canPublishComments, parent, message) => {
      const world = createWorld(parent);
      world.canPublishComments = canPublishComments;
      const comment = world.addComment('reply-1');

      await world.sweep();

      expect(world.sent).toEqual([]);
      expect(comment).toMatchObject({
        targetError: { code: 'thread_comment_failed', message },
        targetExecutionState: FAILED,
      });
    },
  );

  it('fails an X comment the wallet can no longer pay for, without sending it', async () => {
    const world = createWorld();
    world.balance = 2;
    const comment = world.addComment('reply-1');

    await world.sweep();

    expect(world.sent).toEqual([]);
    expect(world.charges).toEqual([]);
    expect(comment).toMatchObject({
      targetError: {
        code: 'x_posting_insufficient_credits',
        message: expect.stringMatching(
          /This needs 3 credits and you have 2\..*https:\/\/app\.genfeed\.ai/s,
        ),
      },
      targetExecutionState: FAILED,
    });
  });

  it('tries a comment three times, then fails it', async () => {
    const world = createWorld();
    world.onPublish = () => {
      throw new Error('provider down');
    };
    const comment = world.addComment('reply-1');

    const states = [];
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      comment.lastAttemptAt = null;
      await world.sweep();
      states.push([comment.retryCount, comment.targetExecutionState]);
    }

    expect(states).toEqual([
      [1, SCHEDULED],
      [2, SCHEDULED],
      [3, FAILED],
    ]);
    expect(comment.targetError).toMatchObject({ message: 'provider down' });
  });

  it('stops a thread at a comment that was taken after the list was read', async () => {
    const world = createWorld();
    const first = world.addComment('reply-1', { order: 1 });
    world.addComment('reply-2', { order: 2 });
    world.onQuery = (statement) => {
      if (statement === 'post.updateMany') first.isDeleted = true;
    };

    await world.sweep();

    expect(world.sent).toEqual([]);
  });

  describe('one sweep at a time', () => {
    it('sends nothing while another run holds the lock', async () => {
      const world = createWorld();
      world.addComment('reply-1');
      world.locks.set(LOCK, 'other-run');

      await world.sweep();

      expect(world.sent).toEqual([]);
      expect(world.locks.get(LOCK)).toBe('other-run');
    });

    it('frees the lock after a failed sweep, so the next one sends', async () => {
      const world = createWorld();
      world.addComment('reply-1');
      world.onQuery = () => {
        throw new Error('db down');
      };
      await world.sweep();
      expect(world.locks.size).toBe(0);

      world.onQuery = () => {};
      await world.sweep();
      expect(world.sent).toHaveLength(1);
    });

    it('stops when another run took the lock over', async () => {
      const world = createWorld();
      world.addComment('reply-1');
      world.onQuery = () => {
        world.locks.set(LOCK, 'other-run');
      };

      await world.sweep();

      expect(world.sent).toEqual([]);
      expect(world.locks.get(LOCK)).toBe('other-run');
    });
  });
});
