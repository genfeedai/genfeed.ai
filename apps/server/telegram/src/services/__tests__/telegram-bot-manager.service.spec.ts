import { REDIS_EVENTS } from '@genfeedai/integrations';
import {
  BOT_TOKEN,
  createChatUser,
  createTelegramBots,
  storedIntegration,
} from '@telegram/services/telegram-bots.testing';
import { telegram } from '@telegram/services/telegram-chat.testing';

vi.mock('grammy', async (importOriginal) => {
  const grammy = await importOriginal<typeof import('grammy')>();
  const { telegram: chat } = await import(
    '@telegram/services/telegram-chat.testing'
  );
  return {
    ...grammy,
    Bot: class extends grammy.Bot {
      constructor(token: string) {
        super(token);
        this.api.config.use((_send, method, payload, signal) =>
          chat.call(token, method, payload, signal),
        );
      }
    },
  };
});

const OTHER_TOKEN = '2002:bot-secret';
const NEW_TOKEN = '3003:bot-secret';

describe('TelegramBotManager bots', () => {
  let bots: ReturnType<typeof createTelegramBots>;

  /** Let the bots connect, disconnect and follow Redis events. */
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const changed = async (
    channel: string,
    integrationId = 'telegram-1',
    platform = 'TELEGRAM',
  ) => {
    bots.api.emit(channel, { integrationId, orgId: 'org-1', platform });
    await settle();
  };
  const start = async () => {
    await bots.manager.onModuleInit();
    await settle();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    telegram.reset();
    bots = createTelegramBots();
  });

  afterEach(async () => {
    await bots.manager.onModuleDestroy();
    vi.useRealTimers();
  });

  describe('starting', () => {
    it('brings every active Telegram integration online', async () => {
      bots.api.integrations.push(
        storedIntegration(),
        storedIntegration({ botToken: OTHER_TOKEN, id: 'telegram-2' }),
        storedIntegration({ botToken: 'paused', id: 'p', status: 'PAUSED' }),
        storedIntegration({ botToken: 'x', id: 'd', platform: 'DISCORD' }),
      );

      await start();

      expect(telegram.listening).toEqual([BOT_TOKEN, OTHER_TOKEN]);
      expect(bots.manager.getActiveCount()).toBe(2);
    });

    it('stays up without bots when there are none to start', async () => {
      await start();

      expect(telegram.listening).toEqual([]);
      expect(bots.manager.getActiveCount()).toBe(0);
    });

    it('starts the other bots when one has no usable token', async () => {
      bots.api.integrations.push(
        storedIntegration({ botToken: [], id: 'broken' }),
        storedIntegration(),
      );

      await start();

      expect(telegram.listening).toEqual([BOT_TOKEN]);
      expect(bots.manager.getActiveCount()).toBe(1);
    });

    it('keeps the other bots online when Telegram rejects one token', async () => {
      telegram.rejectedTokens.add(OTHER_TOKEN);
      bots.api.integrations.push(
        storedIntegration({ botToken: OTHER_TOKEN, id: 'telegram-2' }),
        storedIntegration(),
      );

      await start();

      expect(telegram.listening).toEqual([BOT_TOKEN]);
      expect(bots.logger.error).toHaveBeenCalledWith(
        'Failed to start bot telegram-2:',
        expect.objectContaining({
          message: expect.stringContaining('Unauthorized'),
        }),
      );
    });

    it('starts without bots when the API is down, and keeps the key out of the logs', async () => {
      bots.api.integrations.push(storedIntegration());
      bots.api.refuse(
        '/integrations/TELEGRAM',
        'connect ECONNREFUSED, sent Bearer internal-key',
      );

      await start();

      expect(telegram.listening).toEqual([]);
      const logged = JSON.stringify(vi.mocked(bots.logger.error).mock.calls);
      expect(logged).toContain('Failed to fetch integrations');
      expect(logged).not.toContain('internal-key');
    });

    it('says what is missing when no API key is configured', async () => {
      bots = createTelegramBots({ apiKey: '' });
      bots.api.integrations.push(storedIntegration());

      await start();

      expect(telegram.listening).toEqual([]);
      expect(bots.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('API_KEY not configured'),
      );
    });

    it('fails the start when it cannot follow integration changes', async () => {
      bots.api.redis.subscribe = async () => {
        throw new Error('redis down');
      };

      await expect(bots.manager.onModuleInit()).rejects.toThrow('redis down');
    });
  });

  describe('stopping', () => {
    it('takes every bot offline with the module', async () => {
      bots.api.integrations.push(
        storedIntegration(),
        storedIntegration({ botToken: OTHER_TOKEN, id: 'telegram-2' }),
      );
      await start();

      await bots.manager.onModuleDestroy();

      expect(telegram.listening).toEqual([]);
      expect(bots.manager.getActiveCount()).toBe(0);
    });

    it('stops the remaining bots when one does not stop cleanly', async () => {
      bots.api.integrations.push(
        storedIntegration(),
        storedIntegration({ botToken: OTHER_TOKEN, id: 'telegram-2' }),
      );
      await start();
      // Stopping confirms the last update with Telegram; that call fails.
      telegram.failNext('getUpdates');

      await bots.manager.onModuleDestroy();

      expect(telegram.listening).toEqual([]);
      expect(bots.manager.getActiveCount()).toBe(0);
    });

    it('forgets conversations, so a restarted bot begins afresh', async () => {
      bots.api.integrations.push(storedIntegration());
      bots.api.workflows.set('org-1', [{ id: 'wf-1', name: 'Generator' }]);
      await start();
      const user = createChatUser();
      await user.say('/workflows');
      await bots.manager.onModuleDestroy();
      await start();

      const [status] = await user.say('/status');

      expect(status?.text).toContain('Idle');
    });
  });

  describe('following integration changes', () => {
    it('brings a new integration online and answers its users', async () => {
      await start();
      bots.api.integrations.push(storedIntegration());

      await changed(REDIS_EVENTS.INTEGRATION_CREATED);

      expect(telegram.listening).toEqual([BOT_TOKEN]);
      const [help] = await createChatUser().say('/start');
      expect(help?.text).toContain('Genfeed AI Bot');
    });

    it('replaces the bot when the token changed', async () => {
      bots.api.integrations.push(storedIntegration());
      await start();
      bots.api.integrations[0] = storedIntegration({ botToken: NEW_TOKEN });

      await changed(REDIS_EVENTS.INTEGRATION_UPDATED);

      expect(telegram.listening).toEqual([NEW_TOKEN]);
      expect(bots.manager.getActiveCount()).toBe(1);
    });

    it('replaces the bot when an integration is announced twice', async () => {
      bots.api.integrations.push(storedIntegration());
      await start();
      bots.api.integrations[0] = storedIntegration({ botToken: NEW_TOKEN });

      await changed(REDIS_EVENTS.INTEGRATION_CREATED);

      expect(telegram.listening).toEqual([NEW_TOKEN]);
      expect(bots.manager.getActiveCount()).toBe(1);
    });

    it('takes a paused integration offline', async () => {
      bots.api.integrations.push(storedIntegration());
      await start();
      bots.api.integrations[0] = storedIntegration({ status: 'PAUSED' });

      await changed(REDIS_EVENTS.INTEGRATION_UPDATED);

      expect(telegram.listening).toEqual([]);
    });

    it('takes a deleted integration offline', async () => {
      bots.api.integrations.push(storedIntegration());
      await start();
      bots.api.integrations.length = 0;

      await changed(REDIS_EVENTS.INTEGRATION_DELETED);

      expect(telegram.listening).toEqual([]);
      expect(bots.manager.getActiveCount()).toBe(0);
    });

    it('leaves the running bots alone when an unknown one is deleted', async () => {
      bots.api.integrations.push(storedIntegration());
      await start();

      await changed(REDIS_EVENTS.INTEGRATION_DELETED, 'unknown');

      expect(telegram.listening).toEqual([BOT_TOKEN]);
    });

    it('ignores other platforms and malformed events', async () => {
      await start();
      bots.api.integrations.push(storedIntegration());

      await changed(REDIS_EVENTS.INTEGRATION_CREATED, 'telegram-1', 'DISCORD');
      bots.api.emit(REDIS_EVENTS.INTEGRATION_CREATED, 'garbage');
      bots.api.emit(REDIS_EVENTS.INTEGRATION_CREATED, null);
      await settle();

      expect(telegram.listening).toEqual([]);
    });

    it.each([
      REDIS_EVENTS.INTEGRATION_CREATED,
      REDIS_EVENTS.INTEGRATION_UPDATED,
    ])('keeps the running bot when %s cannot be read back', async (channel) => {
      bots.api.integrations.push(storedIntegration());
      await start();

      bots.api.refuse('/integrations/TELEGRAM/', 'api down');
      await changed(channel);
      bots.api.restore();
      bots.api.reply('/integrations/TELEGRAM/', { id: 'telegram-1' });
      await changed(channel);

      expect(telegram.listening).toEqual([BOT_TOKEN]);
    });

    it('handles each change once after a second start', async () => {
      await start();
      await start();
      bots.api.integrations.push(storedIntegration());
      bots.api.requests.length = 0;

      await changed(REDIS_EVENTS.INTEGRATION_CREATED);

      expect(bots.api.requests.map(({ route }) => route)).toEqual([
        'GET /v1/internal/integrations/TELEGRAM/telegram-1',
      ]);
    });

    it('keeps following changes for the bots that share the channel', async () => {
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
