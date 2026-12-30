import { BotActivitiesService } from '@api/collections/bot-activities/services/bot-activities.service';
import { ProcessedTweetsService } from '@api/collections/processed-tweets/services/processed-tweets.service';
import { ReplyBotConfigsService } from '@api/collections/reply-bot-configs/services/reply-bot-configs.service';
import type { InstagramCommentEvent } from '@api/collections/social-inbox/services/instagram-webhook.util';
import type { InstagramService } from '@api/services/integrations/instagram/services/instagram.service';
import { InstagramCommentDmService } from '@api/services/reply-bot/instagram-comment-dm.service';
import { InstagramCommentDmQueueService } from '@api/services/reply-bot/instagram-comment-dm-queue.service';
import { RateLimitService } from '@api/services/reply-bot/rate-limit.service';
import {
  BotActivitySkipReason,
  BotActivityStatus,
  MemberRole,
  ReplyBotType,
} from '@genfeedai/contracts';
import type { InstagramCommentDmJobData } from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { Queue } from 'bullmq';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const runtime = vi.hoisted(() => ({ cloud: false }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = new Date('2026-12-01T09:00:00.000Z');

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, expected]) => {
    const actual = row[key];
    if (expected instanceof Date) {
      return (actual as Date).getTime() === expected.getTime();
    }
    if (expected && typeof expected === 'object') {
      const { lte } = expected as { lte?: Date };
      return lte !== undefined && (actual as Date) <= lte;
    }
    return actual === expected;
  });
}

/** One in-memory table. `project` derives columns the way a trigger would. */
function createTable(
  options: { project?: (row: Row) => Row; uniqueOn?: string[] } = {},
) {
  const rows: Row[] = [];
  const project = options.project ?? ((row: Row) => row);
  const collides = (row: Row) =>
    options.uniqueOn !== undefined &&
    rows.some((other) => options.uniqueOn?.every((k) => other[k] === row[k]));
  const insert = (data: Row) => {
    const row = project({
      createdAt: new Date(),
      id: `row-${rows.length + 1}`,
      isDeleted: false,
      ...data,
    });
    rows.push(row);
    return row;
  };
  const select = (where?: Where) => rows.filter((row) => matches(row, where));
  const model = {
    create: async ({ data }: { data: Row }) => {
      if (collides(data)) {
        throw Object.assign(new Error('duplicate'), { code: 'P2002' });
      }
      return { ...insert(data) };
    },
    createMany: async ({ data }: { data: Row[] }) => {
      const added = data.filter((row) => !collides(row));
      added.forEach(insert);
      return { count: added.length };
    },
    deleteMany: async ({ where }: { where: Where }) => {
      const gone = select(where);
      for (const row of gone) rows.splice(rows.indexOf(row), 1);
      return { count: gone.length };
    },
    findFirst: async ({ where }: { where: Where }) => {
      const [row] = select(where);
      return row ? { ...row } : null;
    },
    findMany: async ({
      orderBy,
      take,
      where,
    }: {
      orderBy?: { processedAt?: 'desc' };
      take?: number;
      where: Where;
    }) => {
      const found = select(where);
      if (orderBy?.processedAt) {
        found.sort((a, b) => Number(b.processedAt) - Number(a.processedAt));
      }
      return found.slice(0, take).map((row) => ({ ...row }));
    },
    update: async ({ data, where }: { data: Row; where: Where }) => {
      const [row] = select(where);
      return Object.assign(row, project({ ...row, ...data }));
    },
    updateMany: async ({ data, where }: { data: Row; where: Where }) => {
      const found = select(where);
      for (const row of found) {
        Object.assign(row, project({ ...row, ...data }));
      }
      return { count: found.length };
    },
  };
  return { insert, model, rows };
}

function createDatabase() {
  const activities = createTable({
    project: (row) => {
      const data = (row.data ?? {}) as Row;
      return {
        ...row,
        status: data.status,
        triggerTweetId: data.triggerTweetId,
      };
    },
  });
  const claims = createTable({
    uniqueOn: ['organizationId', 'tweetId', 'processedBy'],
  });
  const credentials = createTable();
  const members = createTable();
  const rules = createTable();

  // The advisory lock: one reservation of a bot at a time.
  let lock: Promise<unknown> = Promise.resolve();
  const models = {
    botActivity: activities.model,
    credential: credentials.model,
    member: members.model,
    processedTweet: claims.model,
    replyBotConfig: rules.model,
  };
  const prisma = asPrismaService({
    ...models,
    $transaction: (work: (tx: unknown) => Promise<unknown>) => {
      const run = lock.then(() =>
        work({ ...models, $queryRaw: async () => [] }),
      );
      lock = run.catch(() => undefined);
      return run;
    },
  });
  return { activities, claims, credentials, members, prisma, rules };
}

interface HeldJob {
  data: InstagramCommentDmJobData;
  dueAt: number;
}

/** BullMQ's id rule: adding an id that is still queued adds nothing. */
function createQueue() {
  const jobs = new Map<string, HeldJob>();
  const queue = {
    add: async (
      _name: string,
      data: InstagramCommentDmJobData,
      { delay, jobId }: { delay: number; jobId: string },
    ) => {
      if (!jobs.has(jobId)) {
        // Redis holds text, not objects.
        jobs.set(jobId, {
          data: JSON.parse(JSON.stringify(data)),
          dueAt: Date.now() + delay,
        });
      }
    },
    getJob: async (jobId: string) =>
      jobs.has(jobId)
        ? { getState: async () => 'delayed', remove: async () => undefined }
        : undefined,
  } as unknown as Queue<InstagramCommentDmJobData>;
  return { jobs, queue };
}

function setup() {
  const database = createDatabase();
  const { jobs, queue } = createQueue();
  const logger = createMockLogger();
  const sent: Array<{ commentId: string; message: string; org: string }> = [];
  const reads: string[] = [];
  const instagram = {
    comments: new Map<
      string,
      { isHidden: boolean; text?: string; writtenAt?: Date } | null | Error
    >(),
    onSend: undefined as (() => void) | undefined,
  };

  for (const org of ['1', '2']) {
    database.credentials.insert({
      brandId: `brand-${org}`,
      externalId: 'account-1',
      id: `credential-${org}`,
      isConnected: true,
      organizationId: `org-${org}`,
      platform: 'INSTAGRAM',
      userId: `user-${org}`,
    });
  }

  const addRule = (
    config: Row = {},
    { id = 'rule-1', org = '1' }: { id?: string; org?: string } = {},
  ) =>
    database.rules.insert({
      brandId: `brand-${org}`,
      config: {
        credentialId: `credential-${org}`,
        dmConfig: { template: 'Hi {username}' },
        filters: { includeKeywords: ['link'] },
        ...config,
      },
      id,
      isActive: true,
      organizationId: `org-${org}`,
      type: ReplyBotType.COMMENT_TO_DM,
      userId: `user-${org}`,
    });

  /** Every process has its own services; they share the database and queue. */
  const createProcess = () =>
    new InstagramCommentDmService(
      new BotActivitiesService(database.prisma, logger),
      {
        readComment: async (_org: string, _brand: string, id: string) => {
          reads.push(id);
          const comment = instagram.comments.get(id);
          if (comment instanceof Error) throw comment;
          return comment === undefined ? { isHidden: false } : comment;
        },
        sendPrivateReply: async (
          org: string,
          _brand: string,
          commentId: string,
          message: string,
        ) => {
          instagram.onSend?.();
          sent.push({ commentId, message, org });
          return 'message-1';
        },
      } as unknown as InstagramService,
      logger,
      database.prisma,
      new ProcessedTweetsService(database.prisma, logger),
      new InstagramCommentDmQueueService(queue),
      new RateLimitService(logger, database.prisma),
      new ReplyBotConfigsService(database.prisma, logger),
    );

  const api = createProcess();
  const comment = (
    commentId: string,
    from = 'ada',
    overrides: Partial<InstagramCommentEvent> = {},
  ): InstagramCommentEvent => ({
    accountId: 'account-1',
    commentId,
    fromId: `id-${from}`,
    fromUsername: from,
    mediaId: `post-of-${commentId}`,
    notifiedAt: new Date(),
    text: 'link please',
    ...overrides,
  });

  /** Moves the clock, running each job when it is due, as the worker does. */
  const advance = async (ms: number, worker = createProcess()) => {
    const end = Date.now() + ms;
    for (;;) {
      const next = [...jobs.entries()]
        .filter(([, job]) => job.dueAt <= end)
        .sort(([, a], [, b]) => a.dueAt - b.dueAt)[0];
      if (!next) break;
      const [id, job] = next;
      vi.setSystemTime(Math.max(job.dueAt, Date.now()));
      const retryAt = await worker.retryHeldComment(job.data);
      if (retryAt) job.dueAt = Math.ceil(retryAt.getTime());
      else jobs.delete(id);
    }
    vi.setSystemTime(end);
  };

  const activityOf = (commentId: string) =>
    database.activities.rows
      .filter((row) => row.triggerTweetId === commentId)
      .map((row) => row.data as Row);

  return {
    activityOf,
    addRule,
    advance,
    api,
    comment,
    createProcess,
    database,
    instagram,
    jobs,
    reads,
    sent,
    sentIds: () => sent.map((message) => message.commentId),
  };
}

describe('Instagram comment to DM: held-back comments', () => {
  beforeEach(() => {
    runtime.cloud = false;
    vi.useFakeTimers({ now: START, toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** Ada got a DM; her second comment, on another post, is held back. */
  async function holdByCooldown(config: Row = {}) {
    const world = setup();
    const rule = world.addRule(config);
    await world.api.handleComments([world.comment('c1')]);
    await world.api.handleComments([world.comment('c2')]);
    return { ...world, rule };
  }

  it('sends a comment held back by the cooldown once it is over', async () => {
    const { activityOf, advance, sentIds } = await holdByCooldown();

    expect(sentIds()).toEqual(['c1']);
    expect(activityOf('c2')).toEqual([
      expect.objectContaining({
        errorMessage: expect.stringContaining('Cooldown'),
        status: BotActivityStatus.PENDING,
      }),
    ]);

    await advance(5 * MINUTE - SECOND);
    expect(sentIds()).toEqual(['c1']);

    await advance(SECOND);
    expect(sentIds()).toEqual(['c1', 'c2']);

    await advance(8 * DAY);
    expect(sentIds()).toEqual(['c1', 'c2']);
    const [activity, ...others] = activityOf('c2');
    expect(others).toEqual([]);
    expect(activity).toMatchObject({
      dmSent: true,
      dmText: 'Hi ada',
      status: BotActivityStatus.COMPLETED,
    });
    expect(activity).not.toHaveProperty('errorMessage');
    expect(activity).not.toHaveProperty('retryAt');
  });

  it('sends a comment held back by the reply limit once it has room', async () => {
    const { activityOf, addRule, advance, api, comment, sentIds } = setup();
    addRule({ rateLimits: { maxRepliesPerHour: 1 } });

    await api.handleComments([comment('c1', 'ada'), comment('c2', 'bob')]);
    expect(sentIds()).toEqual(['c1']);
    expect(activityOf('c2')).toEqual([
      expect.objectContaining({ status: BotActivityStatus.PENDING }),
    ]);

    await advance(HOUR - SECOND);
    expect(sentIds()).toEqual(['c1']);

    await advance(8 * DAY);
    expect(sentIds()).toEqual(['c1', 'c2']);
  });

  it('keeps every hour within the reply limit when many holds end together', async () => {
    const { addRule, advance, api, comment, sent, sentIds } = setup();
    addRule({ rateLimits: { maxRepliesPerDay: 100, maxRepliesPerHour: 3 } });
    const people = Array.from({ length: 12 }, (_, index) => `p${index}`);

    await api.handleComments(people.map((name) => comment(`c-${name}`, name)));
    expect(sent).toHaveLength(3);

    const perHour: number[] = [];
    for (let hour = 0; hour < 12; hour += 1) {
      const before = sent.length;
      await advance(HOUR);
      perHour.push(sent.length - before);
    }
    await advance(3 * DAY);
    expect(Math.max(...perHour)).toBeLessThanOrEqual(3);
    expect(new Set(sentIds()).size).toBe(12);
    expect(sent).toHaveLength(12);
  });

  it('shares the reply limit between the API and the worker', async () => {
    const { addRule, api, comment, createProcess, sent } = setup();
    addRule({ rateLimits: { maxRepliesPerHour: 1 } });

    await Promise.all([
      api.handleComments([comment('c1', 'ada')]),
      createProcess().handleComments([comment('c2', 'bob')]),
    ]);

    expect(sent).toHaveLength(1);
  });

  it('sends once when Instagram delivers the held-back comment twice', async () => {
    const { activityOf, advance, api, comment, jobs, sentIds } =
      await holdByCooldown();

    await api.handleComments([comment('c2')]);
    expect(jobs.size).toBe(1);
    await advance(5 * MINUTE);
    await api.handleComments([comment('c2')]);
    await advance(8 * DAY);

    expect(sentIds()).toEqual(['c1', 'c2']);
    expect(activityOf('c2')).toHaveLength(1);
  });

  it('sends once when a late delivery overtakes the waiting job', async () => {
    const { activityOf, advance, api, comment, sentIds } =
      await holdByCooldown();

    vi.setSystemTime(START.getTime() + 5 * MINUTE);
    await api.handleComments([comment('c2')]);
    await advance(8 * DAY);

    expect(sentIds()).toEqual(['c1', 'c2']);
    expect(activityOf('c2')).toEqual([
      expect.objectContaining({ status: BotActivityStatus.COMPLETED }),
    ]);
  });

  it('sends once when two workers run the job at the same time', async () => {
    const { activityOf, advance, createProcess, jobs, sentIds } =
      await holdByCooldown();
    const [job] = jobs.values();
    vi.setSystemTime(START.getTime() + 5 * MINUTE);

    await Promise.all([
      createProcess().retryHeldComment(job.data),
      createProcess().retryHeldComment(job.data),
    ]);
    await advance(8 * DAY);

    expect(sentIds()).toEqual(['c1', 'c2']);
    expect(activityOf('c2')).toEqual([
      expect.objectContaining({ status: BotActivityStatus.COMPLETED }),
    ]);
  });

  it('does not send again when a run died after it claimed the comment', async () => {
    const { activityOf, advance, database, sentIds } = await holdByCooldown();
    database.claims.insert({
      organizationId: 'org-1',
      processedAt: new Date(),
      processedBy: ReplyBotType.COMMENT_TO_DM,
      tweetId: 'comment:c2',
    });

    await advance(8 * DAY);

    expect(sentIds()).toEqual(['c1']);
    expect(activityOf('c2')).toEqual([
      expect.objectContaining({
        errorMessage: expect.stringContaining('may have been sent'),
        status: BotActivityStatus.FAILED,
      }),
    ]);
  });

  it('does not send again after a send that failed', async () => {
    const { activityOf, advance, instagram, sentIds } = await holdByCooldown();
    instagram.onSend = () => {
      throw new Error('socket hang up');
    };
    await advance(5 * MINUTE);
    instagram.onSend = undefined;
    await advance(8 * DAY);

    expect(sentIds()).toEqual(['c1']);
    expect(activityOf('c2')).toEqual([
      expect.objectContaining({
        errorMessage: 'socket hang up',
        status: BotActivityStatus.FAILED,
      }),
    ]);
  });

  it('sends one DM for the post when the person comments again meanwhile', async () => {
    const { activityOf, advance, api, comment, sentIds } =
      await holdByCooldown();
    vi.setSystemTime(START.getTime() + 5 * MINUTE);
    await api.handleComments([comment('c3', 'ada', { mediaId: 'post-of-c2' })]);

    await advance(8 * DAY);

    expect(sentIds()).toEqual(['c1', 'c3']);
    expect(activityOf('c2')).toEqual([
      expect.objectContaining({
        skipReason: BotActivitySkipReason.ALREADY_PROCESSED,
        status: BotActivityStatus.SKIPPED,
      }),
    ]);
  });

  it('waits again when the retry is held back again', async () => {
    const { activityOf, advance, api, comment, sentIds } =
      await holdByCooldown();
    await api.handleComments([comment('c3')]);

    await advance(5 * MINUTE);
    expect(sentIds()).toHaveLength(2);
    await advance(5 * MINUTE);

    expect([...sentIds()].sort()).toEqual(['c1', 'c2', 'c3']);
    expect(activityOf('c3')).toHaveLength(1);
  });

  it.each<[string, (rule: Row) => void, BotActivitySkipReason]>([
    [
      'switched off',
      (rule) => {
        rule.isActive = false;
      },
      BotActivitySkipReason.BOT_PAUSED,
    ],
    [
      'deleted',
      (rule) => {
        rule.isDeleted = true;
      },
      BotActivitySkipReason.BOT_PAUSED,
    ],
    [
      'given another keyword',
      (rule) => {
        rule.config = {
          ...(rule.config as Row),
          filters: { includeKeywords: ['guide'] },
        };
      },
      BotActivitySkipReason.FILTERED_OUT,
    ],
    [
      'moved to another post',
      (rule) => {
        rule.config = {
          ...(rule.config as Row),
          filters: { includeKeywords: ['link'], mediaIds: ['other'] },
        };
      },
      BotActivitySkipReason.FILTERED_OUT,
    ],
    [
      'moved to another account',
      (rule) => {
        rule.config = { ...(rule.config as Row), credentialId: 'other' };
      },
      BotActivitySkipReason.FILTERED_OUT,
    ],
  ])(
    'sends nothing when the rule was %s',
    async (_label, change, skipReason) => {
      const { activityOf, advance, rule, sentIds } = await holdByCooldown();
      change(rule);

      await advance(8 * DAY);

      expect(sentIds()).toEqual(['c1']);
      expect(activityOf('c2')).toEqual([
        expect.objectContaining({
          skipReason,
          status: BotActivityStatus.SKIPPED,
        }),
      ]);
    },
  );

  it('uses the template and the cooldown as they are at send time', async () => {
    const { advance, rule, sent } = await holdByCooldown();
    rule.config = {
      ...(rule.config as Row),
      dmConfig: { template: 'New text for {username}' },
      rateLimits: { cooldownMinutes: 60 },
    };

    await advance(59 * MINUTE);
    expect(sent).toHaveLength(1);

    await advance(MINUTE);
    expect(sent[1]).toMatchObject({
      commentId: 'c2',
      message: 'New text for ada',
    });
  });

  it('sends nothing once the account is disconnected', async () => {
    const { activityOf, advance, database, sentIds } = await holdByCooldown();
    for (const row of database.credentials.rows) row.isConnected = false;

    await advance(8 * DAY);

    expect(sentIds()).toEqual(['c1']);
    expect(activityOf('c2')[0]).toMatchObject({
      errorMessage: expect.stringContaining('no longer connected'),
      status: BotActivityStatus.SKIPPED,
    });
  });

  it('hosted: sends nothing once the rule owner lost the brand', async () => {
    const { activityOf, advance, database, sentIds } = await holdByCooldown();
    runtime.cloud = true;
    database.members.insert({
      brands: [{ id: 'another-brand' }],
      isActive: true,
      organizationId: 'org-1',
      role: { key: MemberRole.CREATOR },
      userId: 'user-1',
    });

    await advance(8 * DAY);

    expect(sentIds()).toEqual(['c1']);
    expect(activityOf('c2')).toEqual([
      expect.objectContaining({ status: BotActivityStatus.FAILED }),
    ]);
  });

  it.each([
    ['deleted', null],
    ['hidden', { isHidden: true }],
  ])('sends nothing when the comment was %s', async (_label, state) => {
    const { activityOf, advance, instagram, sentIds } = await holdByCooldown();
    instagram.comments.set('c2', state);

    await advance(8 * DAY);

    expect(sentIds()).toEqual(['c1']);
    expect(activityOf('c2')[0]).toMatchObject({
      errorMessage: 'The comment was deleted or hidden',
      status: BotActivityStatus.SKIPPED,
    });
  });

  it('waits when Instagram cannot say whether the comment exists', async () => {
    const { activityOf, advance, instagram, sentIds } = await holdByCooldown();
    instagram.comments.set('c2', new Error('Instagram is down'));

    await advance(2 * HOUR);
    expect(sentIds()).toEqual(['c1']);
    expect(activityOf('c2')[0]).toMatchObject({
      status: BotActivityStatus.PENDING,
    });

    instagram.comments.delete('c2');
    await advance(2 * HOUR);
    expect(sentIds()).toEqual(['c1', 'c2']);
  });

  it('gives up at the end of Meta’s window and says why', async () => {
    const { activityOf, advance, instagram, jobs, sentIds } =
      await holdByCooldown();
    instagram.comments.set('c2', new Error('Instagram is down'));

    await advance(7 * DAY);
    instagram.comments.delete('c2');
    await advance(DAY);

    expect(sentIds()).toEqual(['c1']);
    expect(jobs.size).toBe(0);
    expect(activityOf('c2')[0]).toMatchObject({
      errorMessage: expect.stringContaining('within 7 days'),
      status: BotActivityStatus.SKIPPED,
    });
  });

  it('measures the window from the time the comment was written', async () => {
    const { activityOf, advance, instagram, sentIds } = await holdByCooldown();
    // Instagram reported the comment six days and 23 hours and 58 minutes late.
    instagram.comments.set('c2', {
      isHidden: false,
      writtenAt: new Date(START.getTime() - 7 * DAY + 2 * MINUTE),
    });

    await advance(5 * MINUTE);

    expect(sentIds()).toEqual(['c1']);
    expect(activityOf('c2')[0]).toMatchObject({
      errorMessage: expect.stringContaining('within 7 days'),
      status: BotActivityStatus.SKIPPED,
    });
  });

  it('does not queue a comment whose window ends before the hold', async () => {
    const { activityOf, api, comment, jobs } = await holdByCooldown();

    await api.handleComments([
      comment('c3', 'ada', {
        notifiedAt: new Date(START.getTime() - 7 * DAY + MINUTE),
      }),
    ]);

    expect(jobs.size).toBe(1);
    expect(activityOf('c3')[0]).toMatchObject({
      errorMessage: expect.stringContaining('within 7 days'),
      status: BotActivityStatus.SKIPPED,
    });
  });

  it('records the comment when the retry cannot be queued', async () => {
    const world = setup();
    world.addRule();
    vi.spyOn(
      InstagramCommentDmQueueService.prototype,
      'schedule',
    ).mockRejectedValue(new Error('redis down'));

    await world.api.handleComments([world.comment('c1')]);
    await world.api.handleComments([world.comment('c2')]);

    expect(world.activityOf('c2')).toEqual([
      expect.objectContaining({
        errorMessage: expect.stringContaining('could not be queued'),
        status: BotActivityStatus.SKIPPED,
      }),
    ]);
  });

  it('keeps to the organization of the held-back comment', async () => {
    const world = setup();
    const own = world.addRule();
    world.addRule({}, { id: 'rule-2', org: '2' });
    await world.api.handleComments([world.comment('c1')]);
    await world.api.handleComments([world.comment('c2')]);
    expect(world.sent.map(({ org }) => org)).toEqual(['org-1', 'org-2']);

    // Only the first organization switches its rule off.
    own.isActive = false;
    await world.advance(8 * DAY);

    expect(world.sent.filter(({ commentId }) => commentId === 'c2')).toEqual([
      expect.objectContaining({ org: 'org-2' }),
    ]);

    // A job naming another organization's rule finds nothing to send.
    await world.api.retryHeldComment({
      brandId: 'brand-1',
      comment: {
        accountId: 'account-1',
        commentId: 'c9',
        fromId: 'id-eve',
        mediaId: 'post-9',
        notifiedAt: new Date().toISOString(),
        text: 'link',
      },
      credentialId: 'credential-1',
      organizationId: 'org-1',
      ruleId: 'rule-2',
      userId: 'user-1',
    });
    expect(world.sentIds()).not.toContain('c9');
    expect(world.activityOf('c9')).toEqual([]);
  });

  it('leaves comments skipped before this change alone', async () => {
    const { activityOf, addRule, advance, api, comment, database, sentIds } =
      setup();
    addRule();
    database.activities.insert({
      data: {
        skipReason: BotActivitySkipReason.RATE_LIMITED,
        status: BotActivityStatus.SKIPPED,
        triggerTweetId: 'old',
      },
      organizationId: 'org-1',
      replyBotConfigId: 'rule-1',
    });

    await api.handleComments([comment('c1')]);
    await advance(8 * DAY);

    expect(sentIds()).toEqual(['c1']);
    expect(activityOf('old')).toEqual([
      expect.objectContaining({ status: BotActivityStatus.SKIPPED }),
    ]);
  });
});
