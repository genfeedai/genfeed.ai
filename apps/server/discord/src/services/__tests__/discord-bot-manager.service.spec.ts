import { ConfigService } from '@discord/config/config.service';
import { DiscordBotManager } from '@discord/services/discord-bot-manager.service';
import {
  type IntegrationEvent,
  OrgIntegration,
  REDIS_EVENTS,
} from '@genfeedai/integrations';
import { LoggerService } from '@libs/logger/logger.service';
import { RedisService } from '@libs/redis/redis.service';
import { HttpService } from '@nestjs/axios';
import { Test, TestingModule } from '@nestjs/testing';
import { BaseGuildTextChannel } from 'discord.js';
import { of } from 'rxjs';

// Hoist mocks
const { mockClient, mockRest } = vi.hoisted(() => ({
  mockClient: {
    channels: { fetch: vi.fn() },
    destroy: vi.fn(),
    login: vi.fn(),
    off: vi.fn(),
    on: vi.fn(),
    once: vi.fn(),
    user: { id: '123456789', tag: 'TestBot#1234', username: 'TestBot' },
  },
  mockRest: {
    put: vi.fn().mockResolvedValue([]),
    setToken: vi.fn().mockReturnThis(),
  },
}));

vi.mock('discord.js', () => {
  // The service invokes each of these builders with `new`. A `vi.fn()` spy
  // called with `new` runs its implementation through `Reflect.construct`, and
  // arrow functions are not constructible — so every implementation has to be a
  // real function. Declarations, not expressions: Biome's `useArrowFunction`
  // autofix rewrites function *expressions* straight back to arrows.
  function ActionRowBuilderImpl() {
    return { addComponents: vi.fn().mockReturnThis() };
  }
  function ButtonBuilderImpl() {
    return {
      setCustomId: vi.fn().mockReturnThis(),
      setLabel: vi.fn().mockReturnThis(),
      setStyle: vi.fn().mockReturnThis(),
    };
  }
  function ClientImpl() {
    return mockClient;
  }
  function RestImpl() {
    return mockRest;
  }
  function SlashCommandBuilderImpl() {
    return {
      setDescription: vi.fn().mockReturnThis(),
      setName: vi.fn().mockReturnThis(),
      toJSON: vi.fn().mockReturnValue({}),
    };
  }

  return {
    ActionRowBuilder: vi.fn(ActionRowBuilderImpl),
    // A bare factory replaces the whole module, so every export the service
    // imports must be present or the import throws. The manager uses this one
    // in an `instanceof` check when resolving a send-to-channel target.
    BaseGuildTextChannel: class BaseGuildTextChannel {},
    ButtonBuilder: vi.fn(ButtonBuilderImpl),
    ButtonStyle: { Danger: 4, Primary: 1, Secondary: 2, Success: 3 },
    Client: vi.fn(ClientImpl),
    Events: { ClientReady: 'clientReady' },
    GatewayIntentBits: {
      DirectMessages: 4,
      GuildMessages: 2,
      Guilds: 1,
      MessageContent: 3,
    },
    REST: vi.fn(RestImpl),
    Routes: { applicationCommands: vi.fn().mockReturnValue('/commands') },
    SlashCommandBuilder: vi.fn(SlashCommandBuilderImpl),
  };
});

type DiscordBotInstance = Parameters<
  DiscordBotManager['destroyBotInstance']
>[0];

function toApiIntegration(integration: OrgIntegration) {
  const { orgId, ...fields } = integration;
  return { ...fields, organizationId: orgId };
}

/** The Redis event the API publishes when an integration changes. */
function integrationEvent(integrationId: string): IntegrationEvent {
  return { integrationId, orgId: 'org-redis-event', platform: 'DISCORD' };
}

describe('DiscordBotManager', () => {
  let service: DiscordBotManager;
  let logger: LoggerService;
  let httpService: HttpService;
  let redisService: RedisService;

  const mockIntegration: OrgIntegration = {
    botToken: 'discord-bot-token-123',
    config: {
      allowedUserIds: ['987654321', '123456789'],
      defaultWorkflow: 'wf-discord-gen',
    },
    createdAt: new Date('2024-01-01'),
    id: 'discord-integration-1',
    orgId: 'org-789',
    platform: 'DISCORD',
    status: 'ACTIVE',
    updatedAt: new Date('2024-01-01'),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const mockConfigService = {
      API_KEY: 'test-key',
      API_URL: 'http://localhost:3010',
      get: vi.fn().mockReturnValue('test-value'),
    };

    const mockHttpService = {
      get: vi.fn(),
      post: vi.fn(),
    };

    const mockRedisService = {
      publish: vi.fn(),
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DiscordBotManager,
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: HttpService, useValue: mockHttpService },
        { provide: RedisService, useValue: mockRedisService },
      ],
    }).compile();

    service = module.get<DiscordBotManager>(DiscordBotManager);
    logger = module.get(LoggerService);
    httpService = module.get(HttpService);
    redisService = module.get(RedisService);
  });

  describe('initialize', () => {
    it('should initialize successfully', async () => {
      (httpService.get as ReturnType<typeof vi.fn>).mockReturnValue(
        of({ data: [] }),
      );
      await service.initialize();

      expect(logger.log).toHaveBeenCalledWith(
        'Discord Bot Manager initialized with 0 bots',
      );
      expect(redisService.subscribe).toHaveBeenCalledWith(
        REDIS_EVENTS.INTEGRATION_CREATED,
        expect.any(Function),
      );
    });

    it('starts the remaining integrations when one cannot log in', async () => {
      (httpService.get as ReturnType<typeof vi.fn>).mockReturnValue(
        of({
          data: [
            toApiIntegration({ ...mockIntegration, id: 'discord-broken' }),
            toApiIntegration(mockIntegration),
          ],
        }),
      );
      mockClient.login.mockRejectedValueOnce(
        new Error('An invalid token was provided.'),
      );

      await service.initialize();

      expect(service.getActiveCount()).toBe(1);
    });

    it('should subscribe to the three integration events plus the channel event', async () => {
      (httpService.get as ReturnType<typeof vi.fn>).mockReturnValue(
        of({ data: [] }),
      );
      await service.initialize();

      // `initialize()` runs `subscribeToIntegrationEvents()` (created/updated/
      // deleted) and then `subscribeToChannelEvents()` — four in total.
      expect(redisService.subscribe).toHaveBeenCalledTimes(4);
      expect(redisService.subscribe).toHaveBeenCalledWith(
        REDIS_EVENTS.INTEGRATION_CREATED,
        expect.any(Function),
      );
      expect(redisService.subscribe).toHaveBeenCalledWith(
        REDIS_EVENTS.INTEGRATION_UPDATED,
        expect.any(Function),
      );
      expect(redisService.subscribe).toHaveBeenCalledWith(
        REDIS_EVENTS.INTEGRATION_DELETED,
        expect.any(Function),
      );
      expect(redisService.subscribe).toHaveBeenCalledWith(
        REDIS_EVENTS.DISCORD_SEND_TO_CHANNEL,
        expect.any(Function),
      );
    });
  });

  describe('shutdown', () => {
    it('should shutdown successfully', async () => {
      await service.shutdown();

      expect(logger.log).toHaveBeenCalledWith(
        'Shutting down Discord Bot Manager',
      );
    });

    it('should destroy all active bots', async () => {
      mockClient.login.mockResolvedValue(undefined);
      mockClient.destroy.mockResolvedValue(undefined);

      await service.addIntegration(mockIntegration);
      expect(service.getActiveCount()).toBe(1);

      await service.shutdown();

      expect(mockClient.destroy).toHaveBeenCalled();
      expect(service.getActiveCount()).toBe(0);
    });
  });

  describe('createBotInstance', () => {
    it('should create a Discord client with correct intents', async () => {
      mockClient.login.mockResolvedValue(undefined);

      const instance = await service.createBotInstance(mockIntegration);

      expect(instance).toEqual({
        client: mockClient,
        id: mockIntegration.id,
        integration: mockIntegration,
        orgId: mockIntegration.orgId,
      });

      const { Client } = await import('discord.js');
      expect(Client).toHaveBeenCalledWith({
        intents: [1, 2, 3, 4], // Guilds, GuildMessages, MessageContent, DirectMessages
      });
    });

    it('should register event handlers', async () => {
      mockClient.login.mockResolvedValue(undefined);

      await service.createBotInstance(mockIntegration);

      expect(mockClient.once).toHaveBeenCalledWith(
        'clientReady',
        expect.any(Function),
      );
      expect(mockClient.on).toHaveBeenCalledWith(
        'interactionCreate',
        expect.any(Function),
      );
      expect(mockClient.on).toHaveBeenCalledWith(
        'messageCreate',
        expect.any(Function),
      );
      expect(mockClient.login).toHaveBeenCalledWith('discord-bot-token-123');
    });

    it('should register slash commands on ready event', async () => {
      mockClient.login.mockResolvedValue(undefined);

      mockClient.once.mockImplementation(
        (event: string, callback: (...args: unknown[]) => void) => {
          if (event === 'clientReady') {
            callback({ user: { id: '123456789', tag: 'TestBot#1234' } });
          }
          return mockClient;
        },
      );

      await service.createBotInstance(mockIntegration);

      expect(mockRest.setToken).toHaveBeenCalledWith('discord-bot-token-123');
      expect(mockRest.put).toHaveBeenCalled();
    });

    it('should handle login failure', async () => {
      mockClient.login.mockRejectedValue(new Error('Invalid token'));

      await expect(service.createBotInstance(mockIntegration)).rejects.toThrow(
        'Invalid token',
      );
    });
  });

  describe('destroyBotInstance', () => {
    it('should destroy the Discord client', async () => {
      const mockInstance: DiscordBotInstance = {
        client: mockClient as unknown as DiscordBotInstance['client'],
        id: mockIntegration.id,
        integration: mockIntegration,
        orgId: mockIntegration.orgId,
      };

      mockClient.destroy.mockResolvedValue(undefined);

      await service.destroyBotInstance(mockInstance);

      expect(mockClient.destroy).toHaveBeenCalled();
    });

    it('should handle client destruction failure', async () => {
      const mockInstance: DiscordBotInstance = {
        client: mockClient as unknown as DiscordBotInstance['client'],
        id: mockIntegration.id,
        integration: mockIntegration,
        orgId: mockIntegration.orgId,
      };

      const error = new Error('Destroy failed');
      mockClient.destroy.mockRejectedValue(error);

      await service.destroyBotInstance(mockInstance);

      expect(logger.error).toHaveBeenCalledWith(
        `Error stopping bot ${mockIntegration.id}`,
        expect.objectContaining({ message: error.message }),
      );
    });
  });

  describe('addIntegration', () => {
    it('should add a new Discord integration successfully', async () => {
      mockClient.login.mockResolvedValue(undefined);

      await service.addIntegration(mockIntegration);

      expect(service.getActiveCount()).toBe(1);
    });

    it('should update existing integration when adding duplicate', async () => {
      mockClient.login.mockResolvedValue(undefined);
      mockClient.destroy.mockResolvedValue(undefined);

      await service.addIntegration(mockIntegration);
      expect(service.getActiveCount()).toBe(1);

      await service.addIntegration(mockIntegration);
      expect(service.getActiveCount()).toBe(1);
      expect(mockClient.destroy).toHaveBeenCalled();
    });

    it('should handle creation errors', async () => {
      mockClient.login.mockRejectedValue(
        new Error('Discord client creation failed'),
      );

      await expect(service.addIntegration(mockIntegration)).rejects.toThrow(
        'Discord client creation failed',
      );

      expect(service.getActiveCount()).toBe(0);
    });
  });

  describe('updateIntegration', () => {
    it('should update an existing integration', async () => {
      mockClient.login.mockResolvedValue(undefined);
      mockClient.destroy.mockResolvedValue(undefined);

      await service.addIntegration(mockIntegration);

      const updatedIntegration = {
        ...mockIntegration,
        config: {
          ...mockIntegration.config,
          defaultWorkflow: 'new-discord-workflow',
        },
      };

      await service.updateIntegration(updatedIntegration);

      expect(mockClient.destroy).toHaveBeenCalled();
      expect(mockClient.login).toHaveBeenCalledTimes(2);
      expect(service.getActiveCount()).toBe(1);
    });
  });

  describe('removeIntegration', () => {
    it('should remove an existing integration', async () => {
      mockClient.login.mockResolvedValue(undefined);
      mockClient.destroy.mockResolvedValue(undefined);

      await service.addIntegration(mockIntegration);
      expect(service.getActiveCount()).toBe(1);

      await service.removeIntegration(mockIntegration.id);

      expect(mockClient.destroy).toHaveBeenCalled();
      expect(service.getActiveCount()).toBe(0);
    });

    it('should handle removal of non-existent integration', async () => {
      await service.removeIntegration('non-existent-discord-id');

      expect(logger.warn).toHaveBeenCalledWith(
        'Integration non-existent-discord-id not found',
      );
    });
  });

  describe('getActiveCount', () => {
    it('should return 0 for empty manager', () => {
      expect(service.getActiveCount()).toBe(0);
    });

    it('should return correct count after adding integrations', async () => {
      mockClient.login.mockResolvedValue(undefined);

      await service.addIntegration(mockIntegration);
      expect(service.getActiveCount()).toBe(1);

      const secondIntegration = {
        ...mockIntegration,
        botToken: 'another-discord-token',
        id: 'discord-integration-2',
        orgId: 'org-999',
      };
      await service.addIntegration(secondIntegration);
      expect(service.getActiveCount()).toBe(2);
    });
  });

  describe('fetchAndAddIntegration', () => {
    it('should fetch integration and add it', async () => {
      mockClient.login.mockResolvedValue(undefined);
      (httpService.get as ReturnType<typeof vi.fn>).mockReturnValue(
        of({ data: toApiIntegration(mockIntegration) }),
      );

      await service.handleRedisEvent(
        REDIS_EVENTS.INTEGRATION_CREATED,
        integrationEvent('discord-integration-1'),
      );

      expect(httpService.get).toHaveBeenCalledWith(
        expect.stringContaining(
          '/v1/internal/integrations/DISCORD/discord-integration-1',
        ),
        expect.any(Object),
      );
      expect(service.getActiveCount()).toBe(1);
    });
  });

  describe('fetchAndUpdateIntegration', () => {
    it('should fetch integration and update it', async () => {
      mockClient.login.mockResolvedValue(undefined);
      mockClient.destroy.mockResolvedValue(undefined);

      await service.addIntegration(mockIntegration);
      (httpService.get as ReturnType<typeof vi.fn>).mockReturnValue(
        of({ data: toApiIntegration(mockIntegration) }),
      );

      await service.handleRedisEvent(
        REDIS_EVENTS.INTEGRATION_UPDATED,
        integrationEvent('discord-integration-1'),
      );

      expect(httpService.get).toHaveBeenCalledWith(
        expect.stringContaining(
          '/v1/internal/integrations/DISCORD/discord-integration-1',
        ),
        expect.any(Object),
      );
      expect(service.getActiveCount()).toBe(1);
    });
  });

  describe('Redis hot reload', () => {
    it('should hot-add integration for Discord events only', async () => {
      const handlers = new Map<string, (message: unknown) => void>();

      (redisService.subscribe as ReturnType<typeof vi.fn>).mockImplementation(
        async (channel: string, handler?: (message: unknown) => void) => {
          if (handler) {
            handlers.set(channel, handler);
          }
        },
      );

      (httpService.get as ReturnType<typeof vi.fn>).mockImplementation(
        (url: string) => {
          if (url.endsWith('/v1/internal/integrations/DISCORD')) {
            return of({ data: [] });
          }
          if (
            url.endsWith(
              '/v1/internal/integrations/DISCORD/discord-integration-1',
            )
          ) {
            return of({ data: toApiIntegration(mockIntegration) });
          }
          return of({ data: [] });
        },
      );

      mockClient.login.mockResolvedValue(undefined);

      await service.initialize();

      handlers.get(REDIS_EVENTS.INTEGRATION_CREATED)?.({
        integrationId: 'discord-integration-1',
        orgId: 'org-789',
        platform: 'DISCORD',
      });

      await vi.waitFor(() => expect(service.getActiveCount()).toBe(1));
    });

    it('should ignore events for non-discord platforms', async () => {
      const handlers = new Map<string, (message: unknown) => void>();

      (redisService.subscribe as ReturnType<typeof vi.fn>).mockImplementation(
        async (channel: string, handler?: (message: unknown) => void) => {
          if (handler) {
            handlers.set(channel, handler);
          }
        },
      );

      (httpService.get as ReturnType<typeof vi.fn>).mockReturnValue(
        of({ data: [] }),
      );

      await service.initialize();

      handlers.get(REDIS_EVENTS.INTEGRATION_CREATED)?.({
        integrationId: 'slack-integration-1',
        orgId: 'org-789',
        platform: 'SLACK',
      });

      await new Promise((resolve) => setImmediate(resolve));

      expect(service.getActiveCount()).toBe(0);
    });
  });

  describe('sendToChannel', () => {
    const launch = {
      channelId: 'channel-1',
      message: 'Launch day',
      orgId: 'org-789',
      requestId: 'req-1',
    };

    function textChannel(guildId: string, sent: string[]) {
      return Object.assign(Object.create(BaseGuildTextChannel.prototype), {
        guildId,
        send: async ({ content }: { content: string }) => {
          sent.push(content);
          return { id: 'message-1' };
        },
      });
    }

    beforeEach(() => {
      mockClient.login.mockResolvedValue(undefined);
      mockClient.channels.fetch.mockReset();
    });

    it("sends through the organization's bot", async () => {
      const sent: string[] = [];
      mockClient.channels.fetch.mockResolvedValue(textChannel('guild-1', sent));
      await service.addIntegration(mockIntegration);

      expect(await service.sendToChannel(launch)).toEqual({
        messageUrl: 'https://discord.com/channels/guild-1/channel-1/message-1',
        status: 'delivered',
      });
      expect(sent).toEqual(['Launch day']);
    });

    it('tries the next bot of the organization when the first cannot see the channel', async () => {
      const sent: string[] = [];
      mockClient.channels.fetch
        .mockRejectedValueOnce(new Error('Missing Access'))
        .mockResolvedValueOnce(textChannel('guild-2', sent));
      await service.addIntegration(mockIntegration);
      await service.addIntegration({
        ...mockIntegration,
        id: 'discord-integration-2',
      });

      expect(await service.sendToChannel(launch)).toEqual({
        messageUrl: 'https://discord.com/channels/guild-2/channel-1/message-1',
        status: 'delivered',
      });
      expect(sent).toEqual(['Launch day']);
    });

    it('does not try the next bot when the first may already have posted', async () => {
      const sent: string[] = [];
      const slow = textChannel('guild-1', sent);
      slow.send = async ({ content }: { content: string }) => {
        sent.push(content);
        throw new Error('The operation was aborted');
      };
      mockClient.channels.fetch
        .mockResolvedValueOnce(slow)
        .mockResolvedValueOnce(textChannel('guild-1', sent));
      await service.addIntegration(mockIntegration);
      await service.addIntegration({
        ...mockIntegration,
        id: 'discord-integration-2',
      });

      expect(await service.sendToChannel(launch)).toEqual({
        reason: 'The operation was aborted',
        status: 'unknown',
      });
      expect(sent).toEqual(['Launch day']);
    });

    it("never sends through another organization's bot", async () => {
      const sent: string[] = [];
      mockClient.channels.fetch.mockResolvedValue(textChannel('guild-1', sent));
      await service.addIntegration(mockIntegration);

      expect(
        await service.sendToChannel({ ...launch, orgId: 'org-other' }),
      ).toEqual({
        reason: 'No active bot found for orgId: org-other',
        status: 'failed',
      });
      expect(sent).toEqual([]);
    });
  });

  describe('interaction handling', () => {
    let interactionHandler: (interaction: unknown) => Promise<void>;

    beforeEach(async () => {
      mockClient.login.mockResolvedValue(undefined);

      mockClient.on.mockImplementation(
        (event: string, callback: (...args: unknown[]) => void) => {
          if (event === 'interactionCreate') {
            interactionHandler = callback as (
              interaction: unknown,
            ) => Promise<void>;
          }
          return mockClient;
        },
      );

      await service.createBotInstance(mockIntegration);
    });

    it('should reject unauthorized users', async () => {
      const mockInteraction = {
        channelId: 'channel-1',
        commandName: 'workflows',
        isButton: vi.fn().mockReturnValue(false),
        isChatInputCommand: vi.fn().mockReturnValue(true),
        isRepliable: vi.fn().mockReturnValue(true),
        reply: vi.fn(),
        user: { id: 'unauthorized-user' },
      };

      await interactionHandler(mockInteraction);

      expect(mockInteraction.reply).toHaveBeenCalledWith({
        content: 'You are not authorized to use this bot.',
        ephemeral: true,
      });
    });

    it('should handle /status command for idle user', async () => {
      const mockInteraction = {
        channelId: 'channel-1',
        commandName: 'status',
        isButton: vi.fn().mockReturnValue(false),
        isChatInputCommand: vi.fn().mockReturnValue(true),
        isRepliable: vi.fn().mockReturnValue(true),
        reply: vi.fn(),
        user: { id: '123456789' },
      };

      await interactionHandler(mockInteraction);

      expect(mockInteraction.reply).toHaveBeenCalledWith(
        expect.stringContaining('Idle'),
      );
    });

    it('should handle /cancel command with no active session', async () => {
      const mockInteraction = {
        channelId: 'channel-1',
        commandName: 'cancel',
        isButton: vi.fn().mockReturnValue(false),
        isChatInputCommand: vi.fn().mockReturnValue(true),
        isRepliable: vi.fn().mockReturnValue(true),
        reply: vi.fn(),
        user: { id: '123456789' },
      };

      await interactionHandler(mockInteraction);

      expect(mockInteraction.reply).toHaveBeenCalledWith('Nothing to cancel.');
    });

    it('should handle /settings command', async () => {
      const mockInteraction = {
        channelId: 'channel-1',
        commandName: 'settings',
        isButton: vi.fn().mockReturnValue(false),
        isChatInputCommand: vi.fn().mockReturnValue(true),
        isRepliable: vi.fn().mockReturnValue(true),
        reply: vi.fn(),
        user: { id: '123456789' },
      };

      await interactionHandler(mockInteraction);

      expect(mockInteraction.reply).toHaveBeenCalledWith(
        expect.objectContaining({
          components: expect.any(Array),
          content: expect.stringContaining('Settings'),
        }),
      );
    });

    it('should handle /workflows command', async () => {
      const mockWorkflows = [
        { description: 'Generate images', id: 'wf-1', name: 'Image Gen' },
        { id: 'wf-2', name: 'Video Gen' },
      ];

      (httpService.get as ReturnType<typeof vi.fn>).mockReturnValue(
        of({ data: mockWorkflows }),
      );

      const mockInteraction = {
        channelId: 'channel-1',
        commandName: 'workflows',
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: vi.fn().mockResolvedValue(undefined),
        isButton: vi.fn().mockReturnValue(false),
        isChatInputCommand: vi.fn().mockReturnValue(true),
        isRepliable: vi.fn().mockReturnValue(true),
        user: { id: '123456789' },
      };

      await interactionHandler(mockInteraction);

      expect(mockInteraction.deferReply).toHaveBeenCalled();
      expect(mockInteraction.editReply).toHaveBeenCalledWith(
        expect.objectContaining({
          components: expect.any(Array),
          content: expect.stringContaining('Genfeed AI Workflows'),
        }),
      );
    });

    it('should handle button interaction for settings', async () => {
      const mockInteraction = {
        channelId: 'channel-1',
        customId: 'cfg:img:flux-dev',
        isButton: vi.fn().mockReturnValue(true),
        isChatInputCommand: vi.fn().mockReturnValue(false),
        isRepliable: vi.fn().mockReturnValue(true),
        reply: vi.fn(),
        user: { id: '123456789' },
      };

      await interactionHandler(mockInteraction);

      expect(mockInteraction.reply).toHaveBeenCalledWith(
        expect.objectContaining({
          content: expect.stringContaining('flux-dev'),
          ephemeral: true,
        }),
      );
    });
  });

  describe('message handling', () => {
    let messageHandler: (message: unknown) => Promise<void>;

    beforeEach(async () => {
      mockClient.login.mockResolvedValue(undefined);

      mockClient.on.mockImplementation(
        (event: string, callback: (...args: unknown[]) => void) => {
          if (event === 'messageCreate') {
            messageHandler = callback as (message: unknown) => Promise<void>;
          }
          return mockClient;
        },
      );

      await service.createBotInstance(mockIntegration);
    });

    it('should ignore messages without active session', async () => {
      const mockMessage = {
        attachments: new Map(),
        author: { bot: false, id: '123456789' },
        channel: { send: vi.fn() },
        channelId: 'channel-1',
        content: 'Hello',
      };

      await messageHandler(mockMessage);

      expect(mockMessage.channel.send).not.toHaveBeenCalled();
    });
  });
});
