import {
  BOT_TOKEN,
  createDiscordBots,
  createDiscordUser,
  storedIntegration,
} from '@discord/services/discord-bots.testing';
import { discord } from '@discord/services/discord-server.testing';
import { REDIS_EVENTS } from '@genfeedai/integrations';
import { GatewayIntentBits } from 'discord.js';

vi.mock('discord.js', async (importOriginal) => {
  const library = await importOriginal<typeof import('discord.js')>();
  const server = await import('@discord/services/discord-server.testing');
  server.discord.textChannelPrototype = library.BaseGuildTextChannel.prototype;
  return {
    ...library,
    Client: server.FakeDiscordClient,
    REST: server.FakeDiscordRest,
  };
});

const OTHER_TOKEN = 'discord-other';
const NEW_TOKEN = 'discord-new';

describe('DiscordBotManager bots', () => {
  let bots: ReturnType<typeof createDiscordBots>;

  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const changed = async (
    channel: string,
    integrationId = 'discord-1',
    platform = 'DISCORD',
  ) => {
    bots.api.emit(channel, { integrationId, orgId: 'org-1', platform });
    await settle();
  };
  const start = () => bots.manager.onModuleInit();

  beforeEach(() => {
    discord.reset();
    bots = createDiscordBots();
  });

  describe('starting', () => {
    it('logs in every active Discord integration', async () => {
      bots.api.integrations.push(
        storedIntegration(),
        storedIntegration({ botToken: OTHER_TOKEN, id: 'discord-2' }),
        storedIntegration({ botToken: 'paused', id: 'p', status: 'PAUSED' }),
        storedIntegration({ botToken: 'x', id: 's', platform: 'SLACK' }),
      );

      await start();

      expect(discord.online).toEqual([BOT_TOKEN, OTHER_TOKEN]);
      expect(bots.manager.getActiveCount()).toBe(2);
    });

    it('may read messages in servers and in direct messages', async () => {
      bots.api.integrations.push(storedIntegration());

      await start();

      expect(new Set(discord.client(BOT_TOKEN).options.intents)).toEqual(
        new Set([
          GatewayIntentBits.Guilds,
          GatewayIntentBits.GuildMessages,
          GatewayIntentBits.MessageContent,
          GatewayIntentBits.DirectMessages,
        ]),
      );
    });

    it('offers its four slash commands', async () => {
      bots.api.integrations.push(storedIntegration());

      await start();

      expect(discord.commands.get(BOT_TOKEN)).toEqual([
        'workflows',
        'status',
        'cancel',
        'settings',
      ]);
    });

    it('stays online when Discord refuses the slash commands', async () => {
      discord.isRefusingCommands = true;
      bots.api.integrations.push(storedIntegration());

      await start();

      expect(discord.online).toEqual([BOT_TOKEN]);
      expect(bots.logger.error).toHaveBeenCalledWith(
        'Failed to register slash commands:',
        expect.objectContaining({ message: 'Discord is down' }),
      );
    });

    it('logs in the other bots when Discord rejects one', async () => {
      discord.rejectedTokens.add(OTHER_TOKEN);
      bots.api.integrations.push(
        storedIntegration({ botToken: OTHER_TOKEN, id: 'discord-2' }),
        storedIntegration(),
      );

      await start();

      expect(discord.online).toEqual([BOT_TOKEN]);
      expect(bots.manager.getActiveCount()).toBe(1);
    });

    it.each([
      {
        hint: 'API unavailable',
        problem: 'is unreachable',
        refusal: { message: 'connect ECONNREFUSED 127.0.0.1' },
      },
      {
        hint: 'GENFEEDAI_API_KEY',
        problem: 'refuses the key',
        refusal: { message: 'Unauthorized', status: 401 },
      },
    ])(
      'starts without bots and says why when the API $problem',
      async ({ hint, refusal: { message, ...options } }) => {
        bots.api.integrations.push(storedIntegration());
        bots.api.refuse('/integrations/DISCORD', message, options);

        await start();

        expect(discord.online).toEqual([]);
        expect(bots.logger.warn).toHaveBeenCalledWith(
          expect.stringContaining(hint),
        );
      },
    );

    it('keeps the API key out of the logs when the lookup fails', async () => {
      bots.api.refuse('/integrations/DISCORD', 'sent Bearer internal-key', {
        status: 500,
      });

      await start();

      const logged = JSON.stringify(vi.mocked(bots.logger.error).mock.calls);
      expect(logged).toContain('Failed to fetch integrations');
      expect(logged).toContain('500');
      expect(logged).not.toContain('internal-key');
    });

    it('fails the start when it cannot follow integration changes', async () => {
      bots.api.redis.subscribe = async () => {
        throw new Error('redis down');
      };

      await expect(start()).rejects.toThrow('redis down');
    });
  });

  describe('stopping', () => {
    it('logs every bot out with the module', async () => {
      bots.api.integrations.push(
        storedIntegration(),
        storedIntegration({ botToken: OTHER_TOKEN, id: 'discord-2' }),
      );
      await start();

      await bots.manager.onModuleDestroy();

      expect(discord.online).toEqual([]);
      expect(bots.manager.getActiveCount()).toBe(0);
    });

    it('logs the remaining bots out when one hangs', async () => {
      bots.api.integrations.push(
        storedIntegration(),
        storedIntegration({ botToken: OTHER_TOKEN, id: 'discord-2' }),
      );
      await start();
      discord.stuckTokens.add(BOT_TOKEN);

      await bots.manager.onModuleDestroy();

      expect(discord.online).toEqual([BOT_TOKEN]);
      expect(bots.manager.getActiveCount()).toBe(0);
    });

    it('brings no bot online after that', async () => {
      await start();
      await bots.manager.onModuleDestroy();
      bots.api.integrations.push(storedIntegration());

      await changed(REDIS_EVENTS.INTEGRATION_CREATED);

      expect(discord.online).toEqual([]);
    });

    it('forgets conversations, so a restarted bot begins afresh', async () => {
      bots.api.integrations.push(storedIntegration());
      bots.api.workflows.set('org-1', [{ id: 'wf-1', name: 'Generator' }]);
      await start();
      const user = createDiscordUser();
      await user.command('workflows');
      await bots.manager.onModuleDestroy();
      await start();

      expect((await user.command('status'))[0]?.content).toContain('Idle');
    });
  });

  describe('following integration changes', () => {
    it('brings a new integration online and answers its users', async () => {
      await start();
      bots.api.integrations.push(storedIntegration());

      await changed(REDIS_EVENTS.INTEGRATION_CREATED);

      expect(discord.online).toEqual([BOT_TOKEN]);
      const [status] = await createDiscordUser().command('status');
      expect(status?.content).toContain('Genfeed Bot Status');
    });

    it.each([
      REDIS_EVENTS.INTEGRATION_UPDATED,
      REDIS_EVENTS.INTEGRATION_CREATED,
    ])('replaces a running bot on %s', async (channel) => {
      bots.api.integrations.push(storedIntegration());
      await start();
      bots.api.integrations[0] = storedIntegration({ botToken: NEW_TOKEN });

      await changed(channel);

      expect(discord.online).toEqual([NEW_TOKEN]);
      expect(bots.manager.getActiveCount()).toBe(1);
    });

    it('logs a paused integration out', async () => {
      bots.api.integrations.push(storedIntegration());
      await start();
      bots.api.integrations[0] = storedIntegration({ status: 'PAUSED' });

      await changed(REDIS_EVENTS.INTEGRATION_UPDATED);

      expect(discord.online).toEqual([]);
    });

    it('logs a deleted integration out and no other', async () => {
      bots.api.integrations.push(
        storedIntegration(),
        storedIntegration({ botToken: OTHER_TOKEN, id: 'discord-2' }),
      );
      await start();

      await changed(REDIS_EVENTS.INTEGRATION_DELETED);
      await changed(REDIS_EVENTS.INTEGRATION_DELETED, 'unknown');

      expect(discord.online).toEqual([OTHER_TOKEN]);
      expect(bots.manager.getActiveCount()).toBe(1);
    });

    it('ignores other platforms', async () => {
      await start();
      bots.api.integrations.push(storedIntegration());

      await changed(REDIS_EVENTS.INTEGRATION_CREATED, 'discord-1', 'TELEGRAM');

      expect(discord.online).toEqual([]);
    });

    it.each([
      REDIS_EVENTS.INTEGRATION_CREATED,
      REDIS_EVENTS.INTEGRATION_UPDATED,
    ])('keeps the running bot when %s cannot be read back', async (channel) => {
      bots.api.integrations.push(storedIntegration());
      await start();

      bots.api.refuse('/integrations/DISCORD/', 'api down');
      await changed(channel);
      bots.api.restore();
      bots.api.reply('/integrations/DISCORD/', { id: 'discord-1' });
      await changed(channel);

      expect(discord.online).toEqual([BOT_TOKEN]);
    });
  });

  describe('announcing in a channel', () => {
    async function announce(orgId = 'org-1') {
      bots.api.emit(REDIS_EVENTS.DISCORD_SEND_TO_CHANNEL, {
        channelId: 'news',
        message: 'We are live',
        orgId,
        requestId: '0f8fad5b-d9cb-469f-a165-70867728950e',
      });
      await settle();
      return bots.api.published.at(-1);
    }

    beforeEach(async () => {
      bots.api.integrations.push(
        storedIntegration(),
        storedIntegration({ botToken: OTHER_TOKEN, id: 'discord-2' }),
        storedIntegration({
          botToken: 'foreign',
          id: 'discord-3',
          organizationId: 'org-2',
        }),
      );
      await start();
    });

    it("posts through the organization's bot and reports the link", async () => {
      expect(await announce()).toEqual({
        channel: REDIS_EVENTS.DISCORD_SEND_TO_CHANNEL_RESULT,
        data: {
          messageUrl: 'https://discord.com/channels/guild-1/news/message-1',
          requestId: '0f8fad5b-d9cb-469f-a165-70867728950e',
          status: 'delivered',
        },
      });
      expect(discord.messages).toMatchObject([
        { channelId: 'news', content: 'We are live', token: BOT_TOKEN },
      ]);
    });

    it('uses the next bot when the first is not in that server', async () => {
      discord.channels.set('news', { members: [OTHER_TOKEN] });

      expect(await announce()).toMatchObject({ data: { status: 'delivered' } });
      expect(discord.messages.map(({ token }) => token)).toEqual([OTHER_TOKEN]);
    });

    it("never posts through another organization's bot", async () => {
      discord.channels.set('news', { members: ['foreign'] });

      expect(await announce()).toMatchObject({ data: { status: 'failed' } });
      expect(await announce('org-3')).toMatchObject({
        data: {
          reason: 'No active bot found for orgId: org-3',
          status: 'failed',
        },
      });
      expect(discord.messages).toEqual([]);
    });

    it('does not try again when the message may already be posted', async () => {
      const attempts: string[] = [];
      for (const token of [BOT_TOKEN, OTHER_TOKEN]) {
        const client = discord.client(token);
        const open = client.channels.fetch;
        client.channels.fetch = async (id) => {
          attempts.push(token);
          return open(id);
        };
      }
      discord.channels.set('news', { failure: { message: 'socket hang up' } });

      expect(await announce()).toMatchObject({
        data: { reason: 'socket hang up', status: 'unknown' },
      });
      expect(attempts).toEqual([BOT_TOKEN]);
    });
  });
});
