import { REDIS_EVENTS } from '@genfeedai/integrations';
import {
  BOT_TOKEN,
  createSlackBots,
  createSlackUser,
  storedIntegration,
} from '@slack/services/slack-bots.testing';
import { slack } from '@slack/services/slack-workspace.testing';

vi.mock('@slack/bolt', async () => ({
  App: (await import('@slack/services/slack-workspace.testing')).FakeSlackApp,
}));

const OTHER_TOKEN = 'xoxb-other';
const NEW_TOKEN = 'xoxb-new';

describe('SlackBotManager bots', () => {
  let bots: ReturnType<typeof createSlackBots>;

  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const changed = async (
    channel: string,
    integrationId = 'slack-1',
    platform = 'SLACK',
  ) => {
    bots.api.emit(channel, { integrationId, orgId: 'org-1', platform });
    await settle();
  };
  const start = () => bots.manager.onModuleInit();

  beforeEach(() => {
    slack.reset();
    bots = createSlackBots();
  });

  describe('starting', () => {
    it('connects every active Slack integration over Socket Mode', async () => {
      bots.api.integrations.push(
        storedIntegration(),
        storedIntegration({ botToken: OTHER_TOKEN, id: 'slack-2' }),
        storedIntegration({ botToken: 'paused', id: 'p', status: 'PAUSED' }),
        storedIntegration({ botToken: 'x', id: 'd', platform: 'DISCORD' }),
      );

      await start();

      expect(slack.connected).toEqual([BOT_TOKEN, OTHER_TOKEN]);
      expect(slack.app(BOT_TOKEN).options).toEqual({
        appToken: 'xapp-secret',
        socketMode: true,
        token: BOT_TOKEN,
      });
      expect(bots.manager.getActiveCount()).toBe(2);
    });

    it('connects the other bots when Slack rejects one', async () => {
      slack.rejectedTokens.add(OTHER_TOKEN);
      bots.api.integrations.push(
        storedIntegration({ botToken: OTHER_TOKEN, id: 'slack-2' }),
        storedIntegration(),
      );

      await start();

      expect(slack.connected).toEqual([BOT_TOKEN]);
      expect(bots.manager.getActiveCount()).toBe(1);
    });

    it.each([
      [
        'is unreachable',
        { message: 'connect ECONNREFUSED 127.0.0.1' },
        'API unavailable',
      ],
      [
        'refuses the key',
        { message: 'Unauthorized', status: 401 },
        'GENFEEDAI_API_KEY',
      ],
    ])(
      'starts without bots and says why when the API %s',
      async (_case, { message, ...options }, hint) => {
        bots.api.integrations.push(storedIntegration());
        bots.api.refuse('/integrations/SLACK', message, options);

        await start();

        expect(slack.connected).toEqual([]);
        expect(bots.logger.warn).toHaveBeenCalledWith(
          expect.stringContaining(hint),
        );
      },
    );

    it('keeps the API key out of the logs when the lookup fails', async () => {
      bots.api.refuse('/integrations/SLACK', 'sent Bearer internal-key', {
        status: 500,
      });

      await start();

      const logged = JSON.stringify(vi.mocked(bots.logger.error).mock.calls);
      expect(logged).toContain('Failed to fetch integrations');
      expect(logged).toContain('500');
      expect(logged).not.toContain('internal-key');
    });

    it('stays up when it cannot follow integration changes', async () => {
      bots.api.redis.subscribe = async () => {
        throw new Error('redis down');
      };

      await start();

      expect(slack.connected).toEqual([]);
      expect(bots.logger.error).toHaveBeenCalledWith(
        'Failed to initialize Slack Bot Manager',
        expect.objectContaining({ message: 'redis down' }),
      );
    });
  });

  describe('stopping', () => {
    it('disconnects every bot with the module', async () => {
      bots.api.integrations.push(
        storedIntegration(),
        storedIntegration({ botToken: OTHER_TOKEN, id: 'slack-2' }),
      );
      await start();

      await bots.manager.onModuleDestroy();

      expect(slack.connected).toEqual([]);
      expect(bots.manager.getActiveCount()).toBe(0);
    });

    it('disconnects the remaining bots when one hangs', async () => {
      bots.api.integrations.push(
        storedIntegration(),
        storedIntegration({ botToken: OTHER_TOKEN, id: 'slack-2' }),
      );
      await start();
      slack.stuckTokens.add(BOT_TOKEN);

      await bots.manager.onModuleDestroy();

      expect(slack.connected).toEqual([BOT_TOKEN]);
      expect(bots.manager.getActiveCount()).toBe(0);
    });

    it('forgets conversations, so a restarted bot begins afresh', async () => {
      bots.api.integrations.push(storedIntegration());
      bots.api.workflows.set('org-1', [{ id: 'wf-1', name: 'Generator' }]);
      await start();
      const user = createSlackUser();
      await user.command('/workflows');
      await bots.manager.onModuleDestroy();
      await start();

      expect((await user.command('/status'))[0]?.text).toContain('Idle');
    });
  });

  describe('following integration changes', () => {
    it('connects a new integration and answers its users', async () => {
      await start();
      bots.api.integrations.push(storedIntegration());

      await changed(REDIS_EVENTS.INTEGRATION_CREATED);

      expect(slack.connected).toEqual([BOT_TOKEN]);
      const [status] = await createSlackUser().command('/status');
      expect(status?.text).toContain('Genfeed Bot Status');
    });

    it.each([
      REDIS_EVENTS.INTEGRATION_UPDATED,
      REDIS_EVENTS.INTEGRATION_CREATED,
    ])('replaces a running bot on %s', async (channel) => {
      bots.api.integrations.push(storedIntegration());
      await start();
      bots.api.integrations[0] = storedIntegration({ botToken: NEW_TOKEN });

      await changed(channel);

      expect(slack.connected).toEqual([NEW_TOKEN]);
      expect(bots.manager.getActiveCount()).toBe(1);
    });

    it('disconnects a paused integration', async () => {
      bots.api.integrations.push(storedIntegration());
      await start();
      bots.api.integrations[0] = storedIntegration({ status: 'PAUSED' });

      await changed(REDIS_EVENTS.INTEGRATION_UPDATED);

      expect(slack.connected).toEqual([]);
    });

    it('disconnects a deleted integration and no other', async () => {
      bots.api.integrations.push(
        storedIntegration(),
        storedIntegration({ botToken: OTHER_TOKEN, id: 'slack-2' }),
      );
      await start();

      await changed(REDIS_EVENTS.INTEGRATION_DELETED);
      await changed(REDIS_EVENTS.INTEGRATION_DELETED, 'unknown');

      expect(slack.connected).toEqual([OTHER_TOKEN]);
      expect(bots.manager.getActiveCount()).toBe(1);
    });

    it('ignores other platforms and malformed events', async () => {
      await start();
      bots.api.integrations.push(storedIntegration());

      await changed(REDIS_EVENTS.INTEGRATION_CREATED, 'slack-1', 'TELEGRAM');
      bots.api.emit(REDIS_EVENTS.INTEGRATION_CREATED, 'garbage');
      bots.api.emit(REDIS_EVENTS.INTEGRATION_CREATED, null);
      await settle();

      expect(slack.connected).toEqual([]);
    });

    it.each([
      REDIS_EVENTS.INTEGRATION_CREATED,
      REDIS_EVENTS.INTEGRATION_UPDATED,
    ])('keeps the running bot when %s cannot be read back', async (channel) => {
      bots.api.integrations.push(storedIntegration());
      await start();

      bots.api.refuse('/integrations/SLACK/', 'api down');
      await changed(channel);
      bots.api.restore();
      bots.api.reply('/integrations/SLACK/', { id: 'slack-1' });
      await changed(channel);

      expect(slack.connected).toEqual([BOT_TOKEN]);
    });

    it('keeps the other bots when a new one is rejected by Slack', async () => {
      bots.api.integrations.push(storedIntegration());
      await start();
      slack.rejectedTokens.add(OTHER_TOKEN);
      bots.api.integrations.push(
        storedIntegration({ botToken: OTHER_TOKEN, id: 'slack-2' }),
      );

      await changed(REDIS_EVENTS.INTEGRATION_CREATED, 'slack-2');

      expect(slack.connected).toEqual([BOT_TOKEN]);
      expect(bots.manager.getActiveCount()).toBe(1);
    });

    it('handles each change once after a second start', async () => {
      await start();
      await start();
      bots.api.integrations.push(storedIntegration());
      bots.api.requests.length = 0;

      await changed(REDIS_EVENTS.INTEGRATION_CREATED);

      expect(bots.api.requests.map(({ route }) => route)).toEqual([
        'GET /v1/internal/integrations/SLACK/slack-1',
      ]);
    });

    it('keeps the shared channel open for the other bots', async () => {
      const heard: unknown[] = [];
      await start();
      await bots.api.redis.subscribe(REDIS_EVENTS.INTEGRATION_CREATED, (data) =>
        heard.push(data),
      );

      await bots.manager.onModuleDestroy();
      bots.api.emit(REDIS_EVENTS.INTEGRATION_CREATED, 'for the others');

      expect(heard).toEqual(['for the others']);
    });
  });
});
