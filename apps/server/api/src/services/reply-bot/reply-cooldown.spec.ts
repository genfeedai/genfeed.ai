import { InstagramCommentDmService } from '@api/services/reply-bot/instagram-comment-dm.service';
import {
  RateLimitService,
  type ReplyBotPerson,
} from '@api/services/reply-bot/rate-limit.service';
import { ReplyBotOrchestratorService } from '@api/services/reply-bot/reply-bot-orchestrator.service';
import { REPLY_BOT_ACTION_IDS } from '@api/services/reply-bot/reply-bot-workflow-definition';
import { ReplyInboundProcessorService } from '@api/services/reply-bot/reply-inbound-processor.service';
import { REPLY_INGESTION_ACTION_IDS } from '@api/services/reply-bot/reply-ingestion-workflow-definition';
import { getActionDefinition } from '@genfeedai/actions';
import {
  BotActivitySkipReason,
  BotActivityStatus,
  Platform,
  ReplyBotType,
} from '@genfeedai/contracts';
import { compileActionContract } from '@genfeedai/workflows/engine';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@api/services/campaign/reply-bot-credential.util', () => ({
  toReplyBotCredentialData: () => ({
    accessToken: 'token',
    brandId: 'brand-1',
    platform: 'twitter',
    username: 'genfeed',
  }),
}));

const MINUTE = 60 * 1000;
const logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };

interface SlotRow {
  organizationId: string;
  processedAt: Date;
  processedBy: string;
  tweetId: string;
}
type SlotKey = Omit<SlotRow, 'processedAt'>;

interface BotRow {
  config: { rateLimits?: { cooldownMinutes?: number } };
  id: string;
  organizationId: string;
}

/** The two tables the cooldown reads, shared by every "worker" of a test. */
function createDatabase(cooldownMinutes?: number) {
  const slots: SlotRow[] = [];
  const bots: BotRow[] = ['org-1', 'org-2'].map((organizationId) => ({
    config:
      cooldownMinutes === undefined ? {} : { rateLimits: { cooldownMinutes } },
    id: organizationId === 'org-1' ? 'bot-1' : 'bot-2',
    organizationId,
  }));
  const isSameSlot = (row: SlotRow, key: SlotKey) =>
    row.organizationId === key.organizationId &&
    row.processedBy === key.processedBy &&
    row.tweetId === key.tweetId;

  const prisma = {
    credential: {
      findMany: async ({ where }: { where: { externalId?: string } }) =>
        where.externalId
          ? [
              {
                brandId: 'brand-1',
                id: 'credential-1',
                organizationId: 'org-1',
                userId: 'user-1',
              },
            ]
          : [],
    },
    processedTweet: {
      createMany: async ({ data }: { data: SlotRow[] }) => {
        const added = data.filter(
          (row) => !slots.some((slot) => isSameSlot(slot, row)),
        );
        slots.push(...added);
        return { count: added.length };
      },
      deleteMany: async ({ where }: { where: SlotRow }) => {
        const index = slots.findIndex(
          (slot) =>
            isSameSlot(slot, where) &&
            slot.processedAt.getTime() === where.processedAt.getTime(),
        );
        if (index >= 0) slots.splice(index, 1);
        return { count: index >= 0 ? 1 : 0 };
      },
      findFirst: async ({ where }: { where: SlotKey }) =>
        slots.find((slot) => isSameSlot(slot, where)) ?? null,
      updateMany: async ({
        data,
        where,
      }: {
        data: { processedAt: Date };
        where: SlotKey & { processedAt: { lte: Date } };
      }) => {
        const due = slots.filter(
          (slot) =>
            isSameSlot(slot, where) &&
            slot.processedAt.getTime() <= where.processedAt.lte.getTime(),
        );
        for (const slot of due) slot.processedAt = data.processedAt;
        return { count: due.length };
      },
    },
    replyBotConfig: {
      findFirst: async ({
        where,
      }: {
        where: { id: string; organizationId: string };
      }) => {
        const bot = bots.find(
          (row) =>
            row.id === where.id && row.organizationId === where.organizationId,
        );
        return bot ? { config: bot.config, isActive: true } : null;
      },
    },
  };
  const createWorker = () =>
    new RateLimitService(logger as never, asPrismaService(prisma));
  return { createWorker, prisma };
}

type RegisteredAction = (request: {
  context: { organizationId: string };
  input: Record<string, unknown>;
}) => Promise<Record<string, unknown>>;

function createRunner() {
  const actions = new Map<string, RegisteredAction>();
  return {
    actions,
    registerAction: (id: string, action: RegisteredAction) => {
      actions.set(id, action);
    },
    registerWorkflow: () => undefined,
    /** One node, with its output checked the way the workflow runner checks it. */
    run: async (id: string, input: Record<string, unknown>) => {
      const action = actions.get(id);
      const definition = getActionDefinition(id);
      if (!action || !definition) throw new Error(`Missing action ${id}`);
      const output = await action({
        context: { organizationId: 'org-1' },
        input,
      });
      compileActionContract(id, {
        inputSchema: definition.inputSchema as Record<string, unknown>,
        outputSchema: definition.outputSchema as Record<string, unknown>,
      }).validateOutput(output, {
        nodeId: 'node',
        runId: 'run',
        workflowId: 'workflow',
        workflowVersionId: 'version',
      });
      return output;
    },
  };
}

const CLASSIFIED = {
  confidence: 0.95,
  intent: 'question',
  isAutoSkip: false,
  isNeedsReview: false,
  source: 'decision',
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T12:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('RateLimitService cooldown', () => {
  const ada: ReplyBotPerson = { handle: 'ada', id: '42' };

  it('uses the default the form shows when the bot stores none', async () => {
    const service = createDatabase().createWorker();
    await service.reserveCooldown('bot-1', 'org-1', ada);

    vi.advanceTimersByTime(5 * MINUTE - 1);
    await expect(
      service.reserveCooldown('bot-1', 'org-1', ada),
    ).resolves.toMatchObject({ allowed: false });

    vi.advanceTimersByTime(1);
    await expect(
      service.reserveCooldown('bot-1', 'org-1', ada),
    ).resolves.toMatchObject({ allowed: true });
  });

  it('lets one of two workers answer the same person at the same time', async () => {
    const database = createDatabase(10);

    const verdicts = await Promise.all([
      database.createWorker().reserveCooldown('bot-1', 'org-1', ada),
      database.createWorker().reserveCooldown('bot-1', 'org-1', ada),
    ]);

    expect(verdicts.filter((verdict) => verdict.allowed)).toHaveLength(1);
  });

  it('is off at 0', async () => {
    const service = createDatabase(0).createWorker();

    for (let reply = 0; reply < 2; reply += 1) {
      await expect(
        service.reserveCooldown('bot-1', 'org-1', ada),
      ).resolves.toEqual({ allowed: true });
    }
  });

  it('keeps tenants apart', async () => {
    const service = createDatabase(10).createWorker();
    await service.reserveCooldown('bot-1', 'org-1', ada);

    await expect(
      service.reserveCooldown('bot-2', 'org-2', ada),
    ).resolves.toMatchObject({ allowed: true });
    await expect(
      service.reserveCooldown('bot-1', 'org-2', { id: '43' }),
    ).resolves.toMatchObject({ allowed: false });
  });

  it('never frees the slot of another tenant or of a later run', async () => {
    const service = createDatabase(10).createWorker();
    const first = await service.reserveCooldown('bot-1', 'org-1', ada);
    await service.releaseCooldown('bot-1', 'org-2', ada, first.reservedAt);
    await expect(
      service.reserveCooldown('bot-1', 'org-1', ada),
    ).resolves.toMatchObject({ allowed: false });

    vi.advanceTimersByTime(10 * MINUTE);
    await service.reserveCooldown('bot-1', 'org-1', ada);
    await service.releaseCooldown('bot-1', 'org-1', ada, first.reservedAt);
    await expect(
      service.reserveCooldown('bot-1', 'org-1', ada),
    ).resolves.toMatchObject({ allowed: false });
  });

  it('does not treat unnamed authors as one person', async () => {
    const service = createDatabase(10).createWorker();
    const unnamed = { handle: 'unknown', id: '' };
    await service.reserveCooldown('bot-1', 'org-1', unnamed);

    await expect(
      service.reserveCooldown('bot-1', 'org-1', unnamed),
    ).resolves.toEqual({ allowed: true });
  });
});

describe('polled comments', () => {
  function setup(cooldownMinutes?: number) {
    const database = createDatabase(cooldownMinutes);
    const runner = createRunner();
    const activities: Array<Record<string, unknown>> = [];
    const processed: string[] = [];
    const generated: string[] = [];
    const bot = {
      brandId: 'brand-1',
      id: 'bot-1',
      type: ReplyBotType.COMMENT_RESPONDER as ReplyBotType,
      userId: 'user-1',
    };
    const executor = {
      postReply: vi.fn(
        async (): Promise<Record<string, unknown>> => ({
          contentId: 'reply-1',
          success: true,
        }),
      ),
    };
    const service = new ReplyBotOrchestratorService(
      logger as never,
      {} as never,
      {
        generateReply: async ({ tweetContent }: { tweetContent: string }) => {
          generated.push(tweetContent);
          return { text: 'Thanks!' };
        },
      } as never,
      executor as never,
      database.createWorker(),
      {} as never,
      { findOneById: async () => bot } as never,
      {} as never,
      {
        create: async (activity: Record<string, unknown>) => {
          activities.push(activity);
          return { id: `activity-${activities.length}` };
        },
        findIntentReviewHold: async () => null,
        updateStatus: async () => null,
      } as never,
      {
        markAsProcessed: async (id: string) => {
          processed.push(id);
        },
      } as never,
      { findOne: async () => ({ id: 'credential-1' }) } as never,
      runner as never,
      {} as never,
      { recordAuthorClosedLoop: async () => undefined } as never,
      { classify: async () => CLASSIFIED } as never,
    );
    service.onModuleInit();

    /** The nodes of the content workflow, in order. */
    async function handle(id: string, author: string) {
      const request = {
        botConfigId: 'bot-1',
        content: {
          authorId: `id-${author}`,
          authorUsername: author,
          createdAt: new Date().toISOString(),
          id,
          text: id,
        },
        credentialId: 'credential-1',
        organizationId: 'org-1',
      };
      let state = await runner.run(REPLY_BOT_ACTION_IDS.CLAIM_CONTENT, {
        request,
      });
      state = await runner.run(REPLY_BOT_ACTION_IDS.GENERATE_REPLY, { state });
      state = await runner.run(REPLY_BOT_ACTION_IDS.SEND_REPLY, { state });
      return runner.run(REPLY_BOT_ACTION_IDS.FINALIZE_CONTENT, {
        dmDispatch: { count: 0, results: [] },
        state,
      });
    }
    return { activities, bot, executor, generated, handle, processed };
  }

  it('holds back the second comment of a person and still answers others', async () => {
    const { activities, generated, handle, processed } = setup();

    await handle('ada-1', 'ada');
    const second = await handle('ada-2', 'ada');
    await handle('bob-1', 'bob');

    expect(second).toEqual({ dmSent: false, replySent: false, skipped: true });
    // Held back before a reply was written, not after.
    expect(generated).toEqual(['ada-1', 'bob-1']);
    // Unprocessed, so the next poll offers it again; visible until then.
    expect(processed).toEqual(['ada-1', 'bob-1']);
    expect(activities[1]).toMatchObject({
      brandId: 'brand-1',
      errorMessage: expect.stringContaining('Cooldown'),
      skipReason: BotActivitySkipReason.RATE_LIMITED,
      status: BotActivityStatus.SKIPPED,
      triggerTweetId: 'ada-2',
    });
  });

  it('answers the held-back comment once the cooldown is over', async () => {
    const { generated, handle } = setup();
    await handle('ada-1', 'ada');
    await handle('ada-2', 'ada');

    vi.advanceTimersByTime(5 * MINUTE);
    await handle('ada-2', 'ada');

    expect(generated).toEqual(['ada-1', 'ada-2']);
  });

  it('writes one reply for two comments handled at the same time', async () => {
    const { generated, handle } = setup();

    await Promise.all([handle('ada-1', 'ada'), handle('ada-2', 'ada')]);

    expect(generated).toHaveLength(1);
  });

  it('answers every comment with the cooldown off', async () => {
    const { generated, handle } = setup(0);

    await handle('ada-1', 'ada');
    await handle('ada-2', 'ada');

    expect(generated).toEqual(['ada-1', 'ada-2']);
  });

  it('starts no cooldown when the reply failed to send', async () => {
    const { executor, generated, handle } = setup();
    executor.postReply.mockResolvedValueOnce({ error: 'down', success: false });

    await handle('ada-1', 'ada');
    await handle('ada-1', 'ada');

    expect(generated).toEqual(['ada-1', 'ada-1']);
  });

  it('keeps drafting for a person to post, since nobody was answered', async () => {
    const { bot, executor, generated, handle } = setup();
    bot.type = ReplyBotType.ACCOUNT_MONITOR;

    await Promise.all([handle('ada-1', 'ada'), handle('ada-2', 'ada')]);

    expect(generated).toHaveLength(2);
    expect(executor.postReply).not.toHaveBeenCalled();
  });
});

describe('comments delivered by a webhook or post watch', () => {
  function setup(cooldownMinutes?: number) {
    const database = createDatabase(cooldownMinutes);
    const runner = createRunner();
    const activities: Array<Record<string, unknown>> = [];
    const markAsProcessed = vi.fn();
    const classify = vi.fn(async () => CLASSIFIED);
    const service = new ReplyInboundProcessorService(
      { isProcessed: async () => false, markAsProcessed } as never,
      {
        create: async (activity: Record<string, unknown>) => {
          activities.push(activity);
        },
        findIntentReviewHold: async () => null,
      } as never,
      {
        findActiveResponder: async () => ({
          botConfigId: 'bot-1',
          userId: 'user-1',
        }),
      } as never,
      runner as never,
      {} as never,
      { classify } as never,
      asPrismaService(database.prisma),
      database.createWorker(),
    );
    service.onModuleInit();

    /** Returns whether the comment went on to the send workflow. */
    async function handle(id: string, author: string, isSent = true) {
      const request = {
        brandId: 'brand-1',
        commentAuthorId: `id-${author}`,
        commentAuthorUsername: author,
        commentId: id,
        commentText: id,
        organizationId: 'org-1',
        parentPostId: 'post-1',
        platform: Platform.TWITTER,
        receivedAt: new Date().toISOString(),
        source: 'xaa',
      };
      const state = await runner.run(
        REPLY_INGESTION_ACTION_IDS.PREPARE_INBOUND,
        { request },
      );
      const items = state.items as unknown[];
      await runner.run(REPLY_INGESTION_ACTION_IDS.FINALIZE_INBOUND, {
        batch: {
          count: items.length,
          results: items.map((_item, index) => ({
            index,
            result: { success: isSent },
          })),
        },
        request,
        state,
      });
      return items.length === 1;
    }
    return { activities, classify, handle, markAsProcessed };
  }

  it('holds back the second comment of a person and still answers others', async () => {
    const { activities, classify, handle, markAsProcessed } = setup();

    await expect(handle('ada-1', 'ada')).resolves.toBe(true);
    await expect(handle('ada-2', 'ada')).resolves.toBe(false);
    await expect(handle('bob-1', 'bob')).resolves.toBe(true);

    expect(classify).toHaveBeenCalledTimes(2);
    // A processed comment would leave the author inbox and later polls.
    expect(markAsProcessed).not.toHaveBeenCalled();
    expect(activities).toEqual([
      expect.objectContaining({
        replyBotConfigId: 'bot-1',
        skipReason: BotActivitySkipReason.RATE_LIMITED,
        status: BotActivityStatus.SKIPPED,
        triggerTweetId: 'ada-2',
      }),
    ]);
  });

  it('answers again after the cooldown', async () => {
    const { handle } = setup();
    await handle('ada-1', 'ada');

    vi.advanceTimersByTime(5 * MINUTE);

    await expect(handle('ada-2', 'ada')).resolves.toBe(true);
  });

  it('answers every comment with the cooldown off', async () => {
    const { handle } = setup(0);
    await handle('ada-1', 'ada');

    await expect(handle('ada-2', 'ada')).resolves.toBe(true);
  });

  it('starts no cooldown when no reply went out', async () => {
    const { classify, handle } = setup();
    classify.mockResolvedValueOnce({ ...CLASSIFIED, isAutoSkip: true });

    await expect(handle('ada-1', 'ada')).resolves.toBe(false);
    await expect(handle('ada-2', 'ada', false)).resolves.toBe(true);
    await expect(handle('ada-3', 'ada')).resolves.toBe(true);
  });
});

describe('Instagram comment to DM', () => {
  function setup() {
    const database = createDatabase();
    const activities: Array<Record<string, unknown>> = [];
    const claims = new Set<string>();
    const sent: string[] = [];
    const rateLimits = database.createWorker();
    // The reply limit has its own spec; only the cooldown is under test here.
    vi.spyOn(rateLimits, 'reserveCapacity').mockResolvedValue({
      allowed: true,
    });
    const service = new InstagramCommentDmService(
      {
        create: async (activity: Record<string, unknown>) => {
          activities.push(activity);
        },
        patchPending: async () => false,
      } as never,
      {
        sendPrivateReply: async (
          _organizationId: string,
          _brandId: string,
          commentId: string,
        ) => {
          sent.push(commentId);
        },
      } as never,
      logger as never,
      asPrismaService(database.prisma),
      {
        isProcessed: async (key: string) => claims.has(key),
        tryClaim: async (key: string) => {
          const isNew = !claims.has(key);
          claims.add(key);
          return isNew;
        },
      } as never,
      { schedule: async () => undefined } as never,
      rateLimits,
      {
        findActiveCommentToDmRules: async () => [
          {
            credentialId: 'credential-1',
            dmConfig: { template: 'Hi {username}' },
            filters: { includeKeywords: ['link'] },
            id: 'bot-1',
            userId: 'user-1',
          },
        ],
        incrementDmCounter: async () => undefined,
      } as never,
    );
    const comment = (commentId: string, from: string, mediaId: string) =>
      service.handleComments([
        {
          accountId: 'account-1',
          commentId,
          fromId: `id-${from}`,
          fromUsername: from,
          mediaId,
          text: 'link',
        },
      ]);
    return { activities, comment, sent };
  }

  it('sends one DM per person inside the cooldown and claims nothing it held back', async () => {
    const { activities, comment, sent } = setup();

    await comment('ada-1', 'ada', 'post-1');
    await comment('ada-2', 'ada', 'post-2');
    await comment('bob-1', 'bob', 'post-2');
    expect(sent).toEqual(['ada-1', 'bob-1']);
    expect(activities[1]).toMatchObject({
      errorMessage: expect.stringContaining('Cooldown'),
      status: BotActivityStatus.PENDING,
      triggerTweetId: 'ada-2',
    });

    vi.advanceTimersByTime(5 * MINUTE);
    await comment('ada-3', 'ada', 'post-2');
    expect(sent).toEqual(['ada-1', 'bob-1', 'ada-3']);
  });

  it('stays silent on a redelivered comment', async () => {
    const { activities, comment } = setup();

    await comment('ada-1', 'ada', 'post-1');
    await comment('ada-1', 'ada', 'post-1');

    expect(activities).toHaveLength(1);
  });
});
