import { BotsLivestreamService } from '@api/collections/bots/services/bots-livestream.service';
import { BotsLivestreamRuntimeService } from '@api/collections/bots/services/bots-livestream-runtime.service';
import { LivestreamBotWorkflowService } from '@api/collections/workflows/services/livestream-bot-workflow.service';
import { actionContractFor } from '@api/shared/testing/action-contract.fixture';
import { createMockLogger } from '@libs/logger/logger.mock';
import { beforeEach, describe, expect, it } from 'vitest';

type Row = Record<string, unknown>;

const storedTarget = {
  channelId: 'channel-1',
  credentialId: 'account-1',
  isEnabled: true,
  platform: 'twitch',
};

const storedBot: Row = {
  brandId: 'brand-1',
  config: {
    livestreamSettings: {
      links: [{ id: 'link-1', label: 'Site', url: 'https://example.com' }],
      transcriptSource: 'restream_chat',
    },
  },
  id: 'bot-1',
  isDeleted: false,
  organizationId: 'org-1',
  targets: [storedTarget],
  userId: 'user-1',
};

/** A record as a workflow could hand it in, differing from the stored one. */
const alteredBot: Row = {
  ...storedBot,
  brandId: 'brand-2',
  organizationId: 'org-2',
  targets: [{ ...storedTarget, credentialId: 'account-2' }],
};

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, value]) => row[key] === value);
}

describe('livestream workflow actions act on stored records', () => {
  let deliveries: Array<{ bot: Row; target: Row }>;
  let syncedBots: Row[];
  let session: Row;
  let service: LivestreamBotWorkflowService;

  beforeEach(() => {
    deliveries = [];
    syncedBots = [];
    const locks = new Set<string>();
    session = {
      botId: 'bot-1',
      data: { status: 'active' },
      id: 'session-1',
      isDeleted: false,
      organizationId: 'org-1',
    };
    const prisma = {
      bot: {
        findFirst: async ({ where }: { where: Row }) =>
          matches(storedBot, where) ? storedBot : null,
      },
      livestreamBotSession: {
        findMany: async ({ where }: { where: Row }) =>
          matches(session, where) ? [session] : [],
        findFirst: async ({ where }: { where: Row }) =>
          matches(session, where) ? session : null,
        update: async ({ data }: { data: Row }) => Object.assign(session, data),
      },
    };
    const restreamChatService = {
      syncActiveSessionChat: async (bot: Row) => {
        syncedBots.push(bot);
        return { ingested: 1, sessionId: 'session-1', skipped: 0 };
      },
    };
    const livestreamService = new BotsLivestreamService(
      prisma as never,
      {
        deliverMessage: async (bot: Row, target: Row) => {
          deliveries.push({ bot, target });
          return {};
        },
      } as never,
      createMockLogger(),
      {} as never,
      new BotsLivestreamRuntimeService(),
      restreamChatService as never,
    );
    service = new LivestreamBotWorkflowService(
      livestreamService,
      {
        acquireLock: async (key: string) => {
          if (locks.has(key)) return false;
          locks.add(key);
          return true;
        },
        releaseLock: async (key: string) => {
          locks.delete(key);
        },
      } as never,
      {
        findOne: async (where: Row) =>
          matches(storedBot, where) ? storedBot : null,
      } as never,
      restreamChatService as never,
    );
  });

  const storedIdentity = { brandId: 'brand-1', organizationId: 'org-1' };

  it('loads the bot of the stored session, not the one named by the item', async () => {
    const result = await service.loadActiveSession('org-1', {
      item: { botId: 'bot-2', id: 'session-1' },
    });

    expect(result).toEqual({ sessionId: 'session-1', status: 'loaded' });
    await service.discoverActiveSessionTargets('org-1', { state: result });
    await service.deliverActiveSessionTarget('org-1', {
      item: storedTarget,
      sessionId: 'session-1',
    });
    expect(deliveries).toMatchObject([{ bot: storedIdentity }]);
  });

  it('skips a session of another organization', async () => {
    const result = await service.loadActiveSession('org-2', {
      item: { id: 'session-1' },
    });

    expect(result).toMatchObject({ status: 'skipped' });
  });

  it('syncs Restream chat for the stored bot of the session', async () => {
    await service.syncActiveSessionRestream('org-1', {
      state: { bot: alteredBot, sessionId: 'session-1', status: 'loaded' },
    });

    expect(syncedBots).toMatchObject([storedIdentity]);
  });

  it('offers only the targets of the stored bot', async () => {
    const result = await service.discoverActiveSessionTargets('org-1', {
      state: { bot: alteredBot, sessionId: 'session-1', status: 'loaded' },
    });

    expect(result.items).toMatchObject([storedTarget]);
    expect(result.baseInput).toEqual({
      organizationId: 'org-1',
      sessionId: 'session-1',
    });
  });

  it('delivers as the stored bot to its stored target', async () => {
    const result = await service.deliverActiveSessionTarget('org-1', {
      bot: alteredBot,
      item: { ...storedTarget, senderId: 'someone-else' },
      sessionId: 'session-1',
    });

    expect(result).toMatchObject({ status: 'processed' });
    expect(deliveries).toMatchObject([
      { bot: storedIdentity, target: { credentialId: 'account-1' } },
    ]);
    expect(deliveries[0]?.target.senderId).toBeUndefined();
  });

  it('skips a target the stored bot does not have', async () => {
    const result = await service.deliverActiveSessionTarget('org-1', {
      bot: alteredBot,
      item: { ...storedTarget, credentialId: 'account-2' },
      sessionId: 'session-1',
    });

    expect(result).toMatchObject({ status: 'skipped' });
    expect(deliveries).toEqual([]);
  });

  const deliverStoredTarget = () =>
    service.deliverActiveSessionTarget('org-1', {
      item: storedTarget,
      sessionId: 'session-1',
    });

  it('passes every session step through the contracts the engine enforces', async () => {
    const run = async (
      actionId: string,
      input: Row,
      execute: () => Row | Promise<Row>,
    ): Promise<Row> => {
      const contract = actionContractFor(actionId);
      contract.validateInput(input);
      const output = await execute();
      contract.validateOutput(output);
      return output;
    };
    const begin = { acquired: true, lockKey: 'key', organizationId: 'org-1' };
    const discovered = await run(
      'livestream.sessions.discover',
      { state: begin },
      () => service.discoverActiveSessions('org-1', { state: begin }),
    );
    const [item] = discovered.items as Row[];
    const loaded = await run(
      'livestream.sessions.load-one',
      { item, organizationId: 'org-1' },
      () => service.loadActiveSession('org-1', { item }),
    );
    const synced = await run(
      'livestream.sessions.sync-restream',
      { state: loaded },
      () => service.syncActiveSessionRestream('org-1', { state: loaded }),
    );
    const targets = await run(
      'livestream.sessions.discover-targets',
      { state: synced },
      () => service.discoverActiveSessionTargets('org-1', { state: synced }),
    );
    const delivery = {
      ...(targets.baseInput as Row),
      item: (targets.items as Row[])[0],
    };
    const delivered = await run(
      'livestream.sessions.deliver-target',
      delivery,
      () => service.deliverActiveSessionTarget('org-1', delivery),
    );
    expect(delivered).toMatchObject({ status: 'processed' });
    const final = {
      batch: { results: [{ result: delivered }] },
      state: targets,
    };
    await run('livestream.sessions.finalize-one', final, () =>
      service.finalizeActiveSession(final),
    );
  });

  it('keeps the contract when the session to deliver no longer exists', async () => {
    const state = { sessionId: 'gone', status: 'loaded' };

    actionContractFor('livestream.sessions.discover-targets').validateOutput(
      await service.discoverActiveSessionTargets('org-1', { state }),
    );
  });

  it('passes the Restream steps through their contracts', async () => {
    const loaded = await service.loadRestreamBot('org-1', { botId: 'bot-1' });
    actionContractFor('livestream.restream.load-bot').validateOutput(loaded);
    const sync = actionContractFor('livestream.restream.sync-chat');
    sync.validateInput({ state: loaded });
    const synced = await service.syncRestreamChat('org-1', { state: loaded });
    sync.validateOutput(synced);
    const finalize = actionContractFor('livestream.restream.finalize');
    finalize.validateInput({ loaded, synced });
    finalize.validateOutput(
      service.finalizeRestreamChat('org-1', { loaded, synced }),
    );
  });

  const minutesAgo = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000).toISOString();

  it.each(['paused', 'stopped'])(
    'does not post in a %s session',
    async (status) => {
      session.data = { status };

      await expect(deliverStoredTarget()).resolves.toMatchObject({
        status: 'skipped',
      });
      expect(deliveries).toEqual([]);
    },
  );

  it.each([
    ['inside the message gap', { lastPostedAt: minutesAgo(1) }],
    ['inside the posting cadence', { lastPostedAt: minutesAgo(5) }],
    [
      'at the hourly cap',
      {
        hourWindowStartedAt: minutesAgo(30),
        hourlyPostCount: 6,
        lastPostedAt: minutesAgo(20),
      },
    ],
  ])('does not post to a platform %s', async (_limit, state) => {
    session.data = {
      platformStates: [{ hourlyPostCount: 1, platform: 'twitch', ...state }],
      status: 'active',
    };

    await expect(deliverStoredTarget()).resolves.toMatchObject({
      status: 'skipped',
    });
    expect(deliveries).toEqual([]);
  });

  it('posts once when the same target is delivered repeatedly', async () => {
    const together = await Promise.all([
      deliverStoredTarget(),
      deliverStoredTarget(),
    ]);
    const after = await deliverStoredTarget();

    expect([...together, after].map((result) => result.status)).toEqual([
      'processed',
      'skipped',
      'skipped',
    ]);
    expect(deliveries).toHaveLength(1);
  });

  it('runs the chat sync on the stored bot named by id', async () => {
    await service.syncRestreamChat('org-1', {
      state: { bot: alteredBot, botId: 'bot-1', status: 'loaded' },
    });

    expect(syncedBots).toEqual([storedBot]);
  });

  it('skips the chat sync for a bot of another organization', async () => {
    const result = await service.syncRestreamChat('org-2', {
      state: { bot: alteredBot, botId: 'bot-1', status: 'loaded' },
    });

    expect(result).toMatchObject({ status: 'skipped' });
    expect(syncedBots).toEqual([]);
  });
});
