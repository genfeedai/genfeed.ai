import { IngredientCategory } from '@genfeedai/contracts';
import { DEFAULT_PLATFORM_FEATURE_SETTINGS } from '@genfeedai/contracts/constants';
import type {
  IDiscordEmbed,
  ModelScanReport,
} from '@genfeedai/contracts/interfaces';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigService } from '@notifications/config/config.service';
import { DiscordService } from '@notifications/services/discord/discord.service';
import { DiscordBotService } from '@notifications/services/discord/discord-bot.service';
import { NotificationRuntimeSettingsService } from '@notifications/services/runtime-settings/notification-runtime-settings.service';
import type { WebhookMessageCreateOptions } from 'discord.js';

const { mockDownloadDiscordAttachment } = vi.hoisted(() => ({
  mockDownloadDiscordAttachment: vi.fn(),
}));

vi.mock('@libs/security/discord-media-attachment', () => ({
  downloadDiscordAttachment: mockDownloadDiscordAttachment,
}));

vi.mock('@libs/utils/caller/caller.util', () => ({
  CallerUtil: {
    getCallerName: vi.fn().mockReturnValue('testCaller'),
  },
}));

interface DiscordServiceHarness {
  service: DiscordService;
}

describe('DiscordService', () => {
  const mockSend = vi.fn();
  const mockWebhookClient = { send: mockSend };

  const mockConfigService = {
    get: vi.fn(),
    isDiscordEnabled: vi.fn().mockReturnValue(true),
  };

  const mockLoggerService = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  const mockDiscordBotService = {
    botReady: false,
    getAlertsWebhook: vi.fn(),
    getBillingWebhook: vi.fn(),
    getDeploymentsWebhook: vi.fn(),
    getIngredientsWebhook: vi.fn(),
    getModelsWebhook: vi.fn(),
    getPostsWebhook: vi.fn(),
    evictStoryboardThread: vi.fn(),
    getStoryboardThread: vi.fn(),
    getUsersWebhook: vi.fn(),
  };

  async function createService(): Promise<DiscordServiceHarness> {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DiscordService,
        { provide: ConfigService, useValue: mockConfigService },
        {
          provide: NotificationRuntimeSettingsService,
          useValue: {
            get: async () => ({
              ...DEFAULT_PLATFORM_FEATURE_SETTINGS,
              discordChannelIdPosts:
                mockConfigService.get('DISCORD_CHANNEL_ID_POSTS') || null,
              discordChannelIdStudio:
                mockConfigService.get('DISCORD_CHANNEL_ID_STUDIO') || null,
              discordChannelIdUsers:
                mockConfigService.get('DISCORD_CHANNEL_ID_USERS') || null,
              discordChannelIdModels:
                mockConfigService.get('DISCORD_CHANNEL_ID_MODELS') || null,
              discordChannelIdBilling:
                mockConfigService.get('DISCORD_CHANNEL_ID_BILLING') || null,
              discordChannelIdDeployments:
                mockConfigService.get('DISCORD_CHANNEL_ID_DEPLOYMENTS') || null,
              discordWebhookNamePrefix:
                mockConfigService.get('DISCORD_WEBHOOK_NAME_PREFIX') || null,
              discordWebhookReason:
                mockConfigService.get('DISCORD_WEBHOOK_REASON') || null,
              discordBotAvatarUrl:
                mockConfigService.get('DISCORD_BOT_AVATAR_URL') || null,
            }),
          },
        },
        { provide: LoggerService, useValue: mockLoggerService },
        { provide: DiscordBotService, useValue: mockDiscordBotService },
      ],
    }).compile();

    return { service: module.get<DiscordService>(DiscordService) };
  }

  function lastSendPayload(): WebhookMessageCreateOptions {
    return mockSend.mock.calls[
      mockSend.mock.calls.length - 1
    ][0] as WebhookMessageCreateOptions;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockDownloadDiscordAttachment.mockImplementation(
      async (_url: string, baseName: string, kind: string) => ({
        attachment: Buffer.from('media'),
        name: `${baseName}.${kind === 'video' ? 'mp4' : 'png'}`,
      }),
    );
    mockDiscordBotService.botReady = false;
    mockSend.mockResolvedValue(undefined);
    mockConfigService.isDiscordEnabled.mockReturnValue(true);
    mockConfigService.get.mockImplementation((key: string) => {
      const values: Record<string, string> = {
        DISCORD_BOT_AVATAR_URL: 'https://cdn/avatar.png',
        GENFEEDAI_APP_URL: 'https://app.genfeed.ai',
      };
      return values[key];
    });
    mockDiscordBotService.getDeploymentsWebhook.mockResolvedValue(
      mockWebhookClient,
    );
    mockDiscordBotService.getIngredientsWebhook.mockResolvedValue(
      mockWebhookClient,
    );
    mockDiscordBotService.getModelsWebhook.mockResolvedValue(mockWebhookClient);
    mockDiscordBotService.getPostsWebhook.mockResolvedValue(mockWebhookClient);
    mockDiscordBotService.getUsersWebhook.mockResolvedValue(mockWebhookClient);
    mockDiscordBotService.getBillingWebhook.mockResolvedValue(
      mockWebhookClient,
    );
  });

  it('should be defined and log enabled initialization', async () => {
    const { service } = await createService();

    expect(service).toBeDefined();
    expect(mockLoggerService.log).toHaveBeenCalledWith(
      'Discord service initialized with bot webhooks',
    );
  });

  it('should not log initialization when Discord is disabled', async () => {
    mockConfigService.isDiscordEnabled.mockReturnValue(false);

    await createService();

    expect(mockLoggerService.log).not.toHaveBeenCalledWith(
      'Discord service initialized with bot webhooks',
    );
  });

  describe('sendChannelTest', () => {
    function configureChannels(ids: Record<string, string>): void {
      mockConfigService.get.mockImplementation(
        (key: string) => ids[key] ?? undefined,
      );
    }

    it('posts a test message to the channel and reports delivery', async () => {
      configureChannels({ DISCORD_CHANNEL_ID_MODELS: 'models-1' });
      mockDiscordBotService.botReady = true;
      const { service } = await createService();

      await expect(service.sendChannelTest('models')).resolves.toEqual({
        status: 'delivered',
      });

      expect(mockDiscordBotService.getModelsWebhook).toHaveBeenCalled();
      expect(lastSendPayload().embeds).toHaveLength(1);
    });

    it('does not use the studio fallback when the models channel ID is empty', async () => {
      configureChannels({ DISCORD_CHANNEL_ID_STUDIO: 'studio-1' });
      mockDiscordBotService.botReady = true;
      const { service } = await createService();

      await expect(service.sendChannelTest('models')).resolves.toEqual({
        reason: 'channel_id_missing',
        status: 'skipped',
      });
      expect(mockSend).not.toHaveBeenCalled();
    });

    it('reports a bot that is not configured or not connected', async () => {
      configureChannels({ DISCORD_CHANNEL_ID_STUDIO: 'studio-1' });
      const { service } = await createService();

      mockConfigService.isDiscordEnabled.mockReturnValue(false);
      await expect(service.sendChannelTest('studio')).resolves.toEqual({
        reason: 'bot_not_configured',
        status: 'skipped',
      });

      mockConfigService.isDiscordEnabled.mockReturnValue(true);
      mockDiscordBotService.botReady = false;
      await expect(service.sendChannelTest('studio')).resolves.toEqual({
        reason: 'bot_not_ready',
        status: 'skipped',
      });
      expect(mockSend).not.toHaveBeenCalled();
    });

    it('reports a channel the bot cannot open', async () => {
      configureChannels({ DISCORD_CHANNEL_ID_STUDIO: 'studio-1' });
      mockDiscordBotService.botReady = true;
      mockDiscordBotService.getIngredientsWebhook.mockResolvedValue(null);
      const { service } = await createService();

      await expect(service.sendChannelTest('studio')).resolves.toEqual({
        reason: 'channel_unreachable',
        status: 'skipped',
      });
    });

    it('reports a rejected send and logs the error', async () => {
      configureChannels({ DISCORD_CHANNEL_ID_USERS: 'users-1' });
      mockDiscordBotService.botReady = true;
      mockSend.mockRejectedValueOnce(new Error('Missing Permissions'));
      const { service } = await createService();

      await expect(service.sendChannelTest('users')).resolves.toEqual({
        reason: 'send_failed',
        status: 'skipped',
      });
      expect(mockLoggerService.error).toHaveBeenCalled();
    });
  });

  describe('sendIngredientNotification', () => {
    const storyboard = {
      layoutPath: '/org/brand/storyboard/run-1',
      runId: 'run-1',
      title: 'Steam shots',
    };

    it('posts a storyboard still into its storyboard thread', async () => {
      mockConfigService.get.mockImplementation((key: string) =>
        key === 'GENFEEDAI_APP_URL' ? 'https://app.genfeed.ai' : undefined,
      );
      mockDiscordBotService.getIngredientsWebhook.mockResolvedValue(
        mockWebhookClient,
      );
      mockDiscordBotService.getStoryboardThread.mockResolvedValue('thread-1');
      const { service } = await createService();

      await service.sendIngredientNotification(
        IngredientCategory.IMAGE,
        'https://cdn/img.png',
        { id: 'ing-1' },
        storyboard,
      );

      expect(mockDiscordBotService.getStoryboardThread).toHaveBeenCalledWith({
        layoutUrl: 'https://app.genfeed.ai/org/brand/storyboard/run-1',
        runId: 'run-1',
        title: 'Steam shots',
      });
      expect(mockSend).toHaveBeenCalledTimes(1);
      const payload = mockSend.mock.calls[0][0] as WebhookMessageCreateOptions;
      expect(payload.threadId).toBe('thread-1');
      expect(JSON.stringify(payload.components)).toContain('Open Storyboard');
    });

    it('falls back to the channel when no thread can be opened', async () => {
      mockDiscordBotService.getIngredientsWebhook.mockResolvedValue(
        mockWebhookClient,
      );
      mockDiscordBotService.getStoryboardThread.mockResolvedValue(null);
      const { service } = await createService();

      await service.sendIngredientNotification(
        IngredientCategory.IMAGE,
        'https://cdn/img.png',
        { id: 'ing-1' },
        storyboard,
      );

      const payload = mockSend.mock.calls[0][0] as WebhookMessageCreateOptions;
      expect(payload.threadId).toBeUndefined();
    });

    it('drops a dead thread and posts to the channel instead', async () => {
      mockDiscordBotService.getIngredientsWebhook.mockResolvedValue(
        mockWebhookClient,
      );
      mockDiscordBotService.getStoryboardThread.mockResolvedValue('gone');
      mockSend
        .mockRejectedValueOnce(new Error('Unknown Channel'))
        .mockResolvedValue(undefined);
      const { service } = await createService();

      await expect(
        service.sendIngredientNotification(
          IngredientCategory.IMAGE,
          'https://cdn/img.png',
          { id: 'ing-1' },
          storyboard,
        ),
      ).resolves.toBe(true);

      expect(mockDiscordBotService.evictStoryboardThread).toHaveBeenCalledWith(
        'run-1',
      );
      expect(mockSend).toHaveBeenCalledTimes(2);
      expect(mockSend.mock.calls[0][0].threadId).toBe('gone');
      expect(mockSend.mock.calls[1][0].threadId).toBeUndefined();
    });

    it('never opens a thread for an ordinary generation', async () => {
      mockDiscordBotService.getIngredientsWebhook.mockResolvedValue(
        mockWebhookClient,
      );
      const { service } = await createService();

      await service.sendIngredientNotification(
        IngredientCategory.IMAGE,
        'https://cdn/img.png',
        { id: 'ing-1' },
      );

      expect(mockDiscordBotService.getStoryboardThread).not.toHaveBeenCalled();
    });

    it('should propagate webhook lookup errors before delivery handling', async () => {
      const lookupError = new Error('webhook lookup failed');
      mockDiscordBotService.getIngredientsWebhook.mockRejectedValueOnce(
        lookupError,
      );
      const { service } = await createService();

      await expect(
        service.sendIngredientNotification(
          IngredientCategory.IMAGE,
          'https://cdn/img.png',
          { id: 'ing-1' },
        ),
      ).rejects.toBe(lookupError);

      expect(mockSend).not.toHaveBeenCalled();
      expect(mockLoggerService.error).not.toHaveBeenCalled();
    });

    it('reports the missing channels and bot readiness', async () => {
      mockConfigService.get.mockImplementation((key: string) =>
        key === 'DISCORD_CHANNEL_ID_USERS' ? '123' : undefined,
      );
      const { service } = await createService();

      await expect(service.status()).resolves.toEqual({
        isBotConfigured: true,
        isBotReady: false,
        missingChannels: ['alerts', 'deployments', 'models', 'posts', 'studio'],
      });
    });

    it('should skip when webhook is unavailable', async () => {
      mockDiscordBotService.getIngredientsWebhook.mockResolvedValue(null);
      const { service } = await createService();

      await service.sendIngredientNotification(
        IngredientCategory.IMAGE,
        'https://cdn/img.png',
        { id: 'ing-1' },
      );

      expect(mockSend).not.toHaveBeenCalled();
      expect(mockLoggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('skipped - webhook not available'),
      );
    });

    it('should send a single embed message with fields and buttons for images', async () => {
      const { service } = await createService();

      await service.sendIngredientNotification(
        IngredientCategory.IMAGE,
        'https://cdn/img.png',
        {
          brand: { label: 'Acme' },
          id: 'ing-1',
          metadata: {
            externalProvider: 'fal',
            height: 1024,
            model: 'flux',
            width: 768,
          },
          prompt: { original: 'a `quoted` prompt' },
        },
      );

      expect(mockSend).toHaveBeenCalledTimes(1);
      const payload = lastSendPayload();
      expect(payload.avatarURL).toBe('https://cdn/avatar.png');
      expect(payload.username).toBe('Genfeed.ai');
      expect(payload.components).toHaveLength(1);

      const embed = payload.embeds?.[0] as {
        color: number;
        fields: Array<{ name: string; value: string }>;
        image?: { url: string };
        title: string;
        url: string;
      };
      expect(embed.color).toBe(0x00ff00);
      expect(embed.title).toBe(`New ${IngredientCategory.IMAGE} Generated`);
      expect(embed.image).toEqual({ url: 'attachment://ing-1.png' });
      expect(payload.files).toEqual([
        { attachment: Buffer.from('media'), name: 'ing-1.png' },
      ]);
      expect(embed.url).toBe(
        'https://app.genfeed.ai/admin/content/ingredients/ing-1?type=image',
      );
      expect(embed.fields.map((field) => field.name)).toEqual([
        'Prompt',
        'Model',
        'Provider',
        'Brand',
        'Dimensions',
      ]);
      expect(embed.fields.find((field) => field.name === 'Prompt')?.value).toBe(
        '```\na `quoted` prompt\n```',
      );
    });

    it('links a music asset to its Library page in the owning organization and brand', async () => {
      const { service } = await createService();

      await service.sendIngredientNotification(
        IngredientCategory.MUSIC,
        'https://cdn/song.mp3',
        {
          brand: { id: 'brand_1', label: 'Genfeed (Review)', slug: 'review' },
          id: 'ing-music-1',
          owner: { organizationSlug: 'genfeed-review', userId: 'user_1' },
        },
      );

      const embed = lastSendPayload().embeds?.[0] as { url: string };
      expect(embed.url).toBe(
        'https://app.genfeed.ai/genfeed-review/review/library/assets?type=audio&asset=ing-music-1',
      );
    });

    it('should truncate prompts to fit a code block inside the field limit', async () => {
      const { service } = await createService();

      await service.sendIngredientNotification(
        IngredientCategory.IMAGE,
        'https://cdn/img.png',
        { id: 'ing-1', prompt: { original: 'x'.repeat(1500) } },
      );

      const embed = lastSendPayload().embeds?.[0] as {
        fields: Array<{ name: string; value: string }>;
      };
      const prompt = embed.fields.find((field) => field.name === 'Prompt');
      expect(prompt?.value.endsWith('...\n```')).toBe(true);
      expect(prompt?.value).toHaveLength(1024);
    });

    it('should send two messages for videos with duration field and thumbnail', async () => {
      const { service } = await createService();

      await service.sendIngredientNotification(
        IngredientCategory.VIDEO,
        'https://cdn/vid.mp4',
        {
          id: 'ing-2',
          metadata: { duration: 8 },
          thumbnailUrl: 'https://cdn/thumb.png',
        },
      );

      expect(mockSend).toHaveBeenCalledTimes(2);
      const firstPayload = mockSend.mock
        .calls[0][0] as WebhookMessageCreateOptions;
      expect(firstPayload.content).toBeUndefined();
      expect(firstPayload.files).toEqual([
        { attachment: Buffer.from('media'), name: 'ing-2-video.mp4' },
      ]);
      expect(firstPayload.embeds).toBeUndefined();
      expect(lastSendPayload().content).toBeUndefined();

      const embed = lastSendPayload().embeds?.[0] as {
        color: number;
        fields: Array<{ name: string; value: string }>;
        image?: { url: string };
      };
      expect(embed.color).toBe(0x0099ff);
      expect(embed.image).toEqual({ url: 'attachment://ing-2.png' });
      expect(embed.fields).toEqual([
        { inline: true, name: 'Duration', value: '8s' },
      ]);
    });

    it('never links the short-lived media URL from the card', async () => {
      const { service } = await createService();

      await service.sendIngredientNotification(
        IngredientCategory.IMAGE,
        'https://cdn/img.png?Signature=secret',
        { id: 'ing-1' },
      );

      expect(JSON.stringify(mockSend.mock.calls)).not.toContain('Signature');
      expect(JSON.stringify(mockLoggerService.log.mock.calls)).not.toContain(
        'Signature',
      );
    });

    it('posts the card without an image when the media cannot be copied', async () => {
      mockDownloadDiscordAttachment.mockResolvedValue(null);
      const { service } = await createService();

      await service.sendIngredientNotification(
        IngredientCategory.VIDEO,
        'https://cdn/vid.mp4',
        { id: 'ing-2', thumbnailUrl: 'https://cdn/thumb.png' },
      );

      expect(mockSend).toHaveBeenCalledTimes(1);
      const payload = lastSendPayload();
      expect(payload.files).toBeUndefined();
      const [embed] = (payload.embeds ?? []) as Array<{ image?: unknown }>;
      expect(embed.image).toBeUndefined();
      expect(mockLoggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('media unavailable'),
        expect.objectContaining({ ingredientId: 'ing-2' }),
      );
    });

    it('should leave the card unlinked when app url is not configured', async () => {
      mockConfigService.get.mockReturnValue(undefined);
      const { service } = await createService();

      await service.sendIngredientNotification(
        IngredientCategory.AUDIO,
        'https://cdn/audio.mp3',
        { id: 'ing-3' },
      );

      const embed = lastSendPayload().embeds?.[0] as {
        color: number;
        url: string;
      };
      expect(embed.url).toBeUndefined();
      expect(embed.color).toBe(0xff00ff);
    });

    it('should log error when webhook send fails', async () => {
      mockSend.mockRejectedValue(new Error('send failed'));
      const { service } = await createService();

      await expect(
        service.sendIngredientNotification(
          IngredientCategory.IMAGE,
          'https://cdn/img.png',
          { id: 'ing-1' },
        ),
      ).rejects.toThrow();

      expect(mockLoggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('failed'),
        expect.any(Error),
      );
    });
  });

  describe('sendVercelNotification', () => {
    it('should skip when webhook is unavailable', async () => {
      mockDiscordBotService.getDeploymentsWebhook.mockResolvedValue(null);
      const { service } = await createService();

      await service.sendVercelNotification({ title: 'Deploy' });

      expect(mockSend).not.toHaveBeenCalled();
    });

    it('should forward the embed to the deployments webhook', async () => {
      const { service } = await createService();

      await service.sendVercelNotification({ title: 'Deploy succeeded' });

      expect(mockSend).toHaveBeenCalledWith({
        avatarURL: 'https://cdn/avatar.png',
        embeds: [{ title: 'Deploy succeeded' }],
        username: 'Genfeed.ai Deployments',
      });
    });

    it('should log error when webhook send fails', async () => {
      mockSend.mockRejectedValue(new Error('send failed'));
      const { service } = await createService();

      await expect(
        service.sendVercelNotification({ title: 'Deploy' }),
      ).rejects.toThrow();

      expect(mockLoggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('failed'),
        expect.any(Error),
      );
    });
  });

  it('exposes an operator alert sender without a direct streak sender', async () => {
    const { service } = await createService();
    expect(service.sendAlertNotification).toBeTypeOf('function');
    expect(service).not.toHaveProperty('sendStreakNotification');
  });

  describe('sendAlertNotification', () => {
    it('posts an operator alert card to the alerts channel, not the posts channel', async () => {
      mockDiscordBotService.getAlertsWebhook.mockResolvedValue(
        mockWebhookClient,
      );
      const { service } = await createService();

      await service.sendAlertNotification({
        description: 'twitter trends has no successful refresh',
        title: 'Trend ingestion missed two scheduled windows',
      });

      const embed = lastSendPayload().embeds?.[0] as {
        color: number;
        description: string;
        title: string;
      };
      expect(embed.title).toBe('Trend ingestion missed two scheduled windows');
      expect(embed.color).toBe(0xef4444);
      expect(embed.description).toContain(
        'twitter trends has no successful refresh',
      );
      expect(embed.description).toContain(
        '```\n# Investigate: Trend ingestion missed two scheduled windows',
      );
      expect(embed.description.endsWith('```')).toBe(true);
      expect(mockDiscordBotService.getPostsWebhook).not.toHaveBeenCalled();
    });

    it('uses a caller-supplied prompt verbatim inside the code block', async () => {
      mockDiscordBotService.getAlertsWebhook.mockResolvedValue(
        mockWebhookClient,
      );
      const { service } = await createService();

      await service.sendAlertNotification({
        description: '2 missed windows',
        prompt: '# Fix trend ingestion health\n\nCheck youtube/trends.',
        title: 'Trend ingestion: 2 missed two scheduled windows',
      });

      const embed = lastSendPayload().embeds?.[0] as { description: string };
      expect(embed.description).toBe(
        '2 missed windows\n```\n# Fix trend ingestion health\n\nCheck youtube/trends.\n```',
      );
    });

    it('omits the copyable prompt on green recovery alerts', async () => {
      mockDiscordBotService.getAlertsWebhook.mockResolvedValue(
        mockWebhookClient,
      );
      const { service } = await createService();

      await service.sendAlertNotification({
        color: 0x22c55e,
        description: 'youtube trends completed a refresh.',
        title: 'Trend ingestion recovered',
      });

      const embed = lastSendPayload().embeds?.[0] as { description: string };
      expect(embed.description).toBe('youtube trends completed a refresh.');
      expect(embed.description).not.toContain('```');
    });

    it('skips the alert when no alerts channel is set', async () => {
      mockDiscordBotService.getAlertsWebhook.mockResolvedValue(null);
      const { service } = await createService();

      await expect(
        service.sendAlertNotification({ description: 'd', title: 't' }),
      ).resolves.toBe(false);
      expect(mockSend).not.toHaveBeenCalled();
    });
  });

  describe('sendModelScanNotification', () => {
    afterEach(() => {
      mockConfigService.get.mockReset();
    });

    const baseReport: ModelScanReport = {
      dataErrors: [],
      delisted: [],
      newDrafts: [],
      priceChanges: [],
      provider: 'replicate',
      removedByProvider: [],
      startedAt: '2026-11-15T06:00:00.000Z',
      totals: {
        drifted: 0,
        draftsCreated: 0,
        errors: 0,
        newModelsFound: 0,
        polled: 0,
        quarantined: 0,
        synchronized: 0,
      },
      unreadable: [],
    };

    it('posts one card with the price change, the prompt and the admin button', async () => {
      mockConfigService.get.mockImplementation((key: string) =>
        key === 'GENFEEDAI_APP_URL' ? 'https://app.genfeed.ai' : undefined,
      );
      const { service } = await createService();

      const isDelivered = await service.sendModelScanNotification({
        ...baseReport,
        priceChanges: [
          {
            changes: [
              {
                component: 'image_output_count',
                newPriceUsd: 0.1,
                oldPriceUsd: 0.05,
                unit: 'output',
                variant: '2k',
              },
            ],
            isUrgent: false,
            modelKey: 'black-forest-labs/flux-3-image',
            pendingRateHash: 'abc',
            sourceUrl: 'https://replicate.com/black-forest-labs/flux-3-image',
            urgentReason: null,
          },
        ],
      });

      expect(isDelivered).toBe(true);
      expect(mockSend).toHaveBeenCalledTimes(1);
      const payload = lastSendPayload();
      const embed = payload.embeds?.[0] as {
        description: string;
        fields: Array<{ name: string; value: string }>;
        title: string;
      };
      expect(embed.title).toBe('Model scan: Replicate');
      expect(embed.fields).toEqual([
        {
          inline: false,
          name: 'Price changes',
          value:
            '**black-forest-labs/flux-3-image** 2k: $0.05 → $0.1 per output',
        },
      ]);
      expect(embed.description).toContain('1 price change');
      expect(embed.description).toContain('```');
      expect(embed.description).toContain('black-forest-labs/flux-3-image');
      expect(JSON.stringify(payload.components)).toContain(
        'https://app.genfeed.ai/admin/automation/models',
      );
    });

    it('sends no card when the run found nothing', async () => {
      const { service } = await createService();

      const isDelivered = await service.sendModelScanNotification(baseReport);

      expect(isDelivered).toBe(true);
      expect(mockSend).not.toHaveBeenCalled();
    });

    it('skips when the models webhook is unavailable', async () => {
      mockDiscordBotService.getModelsWebhook.mockResolvedValue(null);
      const { service } = await createService();

      const isDelivered = await service.sendModelScanNotification({
        ...baseReport,
        removedByProvider: [
          {
            modelKey: 'google/veo-3',
            reason: 'API returned 404',
            sourceUrl: null,
          },
        ],
      });

      expect(isDelivered).toBe(false);
      expect(mockSend).not.toHaveBeenCalled();
    });

    it('lets a failed send retry', async () => {
      mockSend.mockRejectedValue(new Error('send failed'));
      const { service } = await createService();

      await expect(
        service.sendModelScanNotification({
          ...baseReport,
          dataErrors: [
            { modelKey: 'argil/atom', reason: 'not a Replicate model' },
          ],
        }),
      ).rejects.toThrow();
    });
  });

  describe('sendArticleNotification', () => {
    it('should skip when webhook is unavailable', async () => {
      mockDiscordBotService.getPostsWebhook.mockResolvedValue(null);
      const { service } = await createService();

      await service.sendArticleNotification({ label: 'A', slug: 'a' });

      expect(mockSend).not.toHaveBeenCalled();
    });

    it('should build article embed with optional fields', async () => {
      const { service } = await createService();

      await service.sendArticleNotification({
        category: 'News',
        label: 'Launch',
        publicUrl: 'https://genfeed.ai/@genfeedai/articles/launch',
        slug: 'launch',
        summary: 'Big launch',
        thumbnailUrl: 'https://cdn/thumb.png',
      });

      const payload = lastSendPayload();
      expect(payload.components).toHaveLength(1);
      const embed = payload.embeds?.[0] as {
        description: string;
        footer: { text: string };
        image: { url: string };
        title: string;
        url: string;
      };
      expect(embed.title).toBe('Launch');
      expect(embed.url).toBe('https://genfeed.ai/@genfeedai/articles/launch');
      expect(embed.description).toBe('Big launch');
      expect(embed.footer).toEqual({ text: 'News' });
      expect(embed.image).toEqual({ url: 'https://cdn/thumb.png' });
    });

    it('posts as the configured operator bot like every other card', async () => {
      const { service } = await createService();

      await service.sendArticleNotification({
        label: 'Launch',
        slug: 'launch',
      });

      expect(lastSendPayload()).toMatchObject({
        avatarURL: 'https://cdn/avatar.png',
        username: 'Genfeed.ai',
      });
    });

    it('sends no link for an article without a public page', async () => {
      const { service } = await createService();

      await service.sendArticleNotification({ label: 'Draft', slug: 'draft' });

      const payload = lastSendPayload();
      expect(payload.components ?? []).toHaveLength(0);
      expect(payload.embeds?.[0]).not.toHaveProperty('url');
    });

    it('should prefer an explicit public url and log send failures', async () => {
      mockSend.mockRejectedValue(new Error('send failed'));
      const { service } = await createService();

      await expect(
        service.sendArticleNotification({
          label: 'Launch',
          publicUrl: 'https://blog.genfeed.ai/launch',
          slug: 'launch',
        }),
      ).rejects.toThrow();

      expect(mockLoggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('failed'),
        expect.any(Error),
      );
    });
  });

  describe('sendPostPublishedNotification', () => {
    it('skips when the posts webhook is unavailable', async () => {
      mockDiscordBotService.getPostsWebhook.mockResolvedValue(null);
      const { service } = await createService();

      await service.sendPostPublishedNotification({
        platform: 'instagram',
        postId: 'post-1',
      });

      expect(mockSend).not.toHaveBeenCalled();
    });

    it('posts the account, platform and caption with a link to the live post', async () => {
      const { service } = await createService();

      await service.sendPostPublishedNotification({
        accountHandle: '@genfeedai',
        brandLabel: 'Shayla',
        caption: 'Studio day',
        organizationLabel: 'Genfeed',
        platform: 'instagram',
        postId: 'post-1',
        url: 'https://www.instagram.com/p/abc/',
      });

      const payload = lastSendPayload();
      expect(payload.components).toHaveLength(1);
      const embed = payload.embeds?.[0] as IDiscordEmbed;
      expect(embed.title).toBe('Post Published');
      expect(embed.url).toBe('https://www.instagram.com/p/abc/');
      expect(embed.description).toBe('Studio day');
      expect(embed.fields).toEqual([
        { inline: true, name: 'Platform', value: 'instagram' },
        { inline: true, name: 'Account', value: '@genfeedai' },
        { inline: true, name: 'Brand', value: 'Shayla' },
        { inline: true, name: 'Organization', value: 'Genfeed' },
      ]);
    });

    it('shows the post media as the card image', async () => {
      const { service } = await createService();

      await service.sendPostPublishedNotification({
        imageUrl: 'https://api.genfeed.ai/v1/email-media/token',
        platform: 'instagram',
        postId: 'post-1',
      });

      const embed = lastSendPayload().embeds?.[0] as IDiscordEmbed;
      expect(embed.image).toEqual({
        url: 'https://api.genfeed.ai/v1/email-media/token',
      });
    });

    it('drops an image link that is not http(s), which Discord would reject', async () => {
      const { service } = await createService();

      await service.sendPostPublishedNotification({
        imageUrl: 'data:image/png;base64,AAAA',
        platform: 'instagram',
        postId: 'post-1',
      });

      expect(lastSendPayload().embeds?.[0]).not.toHaveProperty('image');
    });

    it('sends no link when the provider url is not http(s)', async () => {
      const { service } = await createService();

      await service.sendPostPublishedNotification({
        platform: 'instagram',
        postId: 'post-1',
        url: 'not a url',
      });

      const payload = lastSendPayload();
      expect(payload.components ?? []).toHaveLength(0);
      expect(payload.embeds?.[0]).not.toHaveProperty('url');
    });
  });

  describe('sendLowCreditsAlert', () => {
    function lastCard(): IDiscordEmbed {
      return lastSendPayload().embeds?.[0] as IDiscordEmbed;
    }

    function buttonOf(payload: WebhookMessageCreateOptions): {
      label: string;
      url: string;
    } {
      const row = payload.components?.[0] as unknown as {
        toJSON: () => { components: Array<{ label: string; url: string }> };
      };
      return row.toJSON().components[0];
    }

    it('should skip when webhook is unavailable', async () => {
      mockDiscordBotService.getBillingWebhook.mockResolvedValue(null);
      const { service } = await createService();

      await service.sendLowCreditsAlert({ balance: 5, organizationId: 'o-1' });

      expect(mockSend).not.toHaveBeenCalled();
    });

    it('names the organization and rounds a fractional balance', async () => {
      const { service } = await createService();

      await service.sendLowCreditsAlert({
        balance: 0.03400999999999854,
        organizationId: testId('org'),
        organizationLabel: 'Katya Studio',
      });

      const card = lastCard();
      expect(card.color).toBe(0xffa500);
      expect(card.title).toBe('Low Credits Alert');
      expect(card.description).toBe(
        'Katya Studio is running low on credits (**0.03** remaining).',
      );
      expect(card.fields).toEqual([
        { inline: true, name: 'Organization', value: 'Katya Studio' },
        { inline: true, name: 'Balance', value: '0.03 credits' },
      ]);
    });

    it('shows a balance under half a cent as below one cent, not zero', async () => {
      const { service } = await createService();

      await service.sendLowCreditsAlert({
        balance: 0.004,
        organizationId: 'o-1',
        organizationLabel: 'Katya Studio',
      });

      expect(lastCard().fields).toContainEqual({
        inline: true,
        name: 'Balance',
        value: '<0.01 credits',
      });
    });

    it('includes a copyable agent prompt when credits are depleted', async () => {
      const { service } = await createService();

      await service.sendLowCreditsAlert({
        balance: 0,
        organizationId: 'o-1',
        organizationLabel: 'Katya Studio',
      });

      const card = lastCard();
      expect(card.color).toBe(0xff0000);
      expect(card.title).toBe('Credits Depleted');
      expect(card.description).toMatch(
        /^Katya Studio has run out of credits\.\n```\n# Investigate depleted credits for Katya Studio/,
      );
      expect(card.description?.endsWith('```')).toBe(true);
    });

    it('falls back to the organization id when no name is known', async () => {
      const { service } = await createService();

      await service.sendLowCreditsAlert({ balance: 5, organizationId: 'o-1' });

      expect(lastCard().fields?.[0]).toEqual({
        inline: true,
        name: 'Organization',
        value: 'o-1',
      });
    });

    it('links the button to the admin organization page', async () => {
      const { service } = await createService();

      await service.sendLowCreditsAlert({ balance: 5, organizationId: 'o-1' });

      expect(buttonOf(lastSendPayload())).toMatchObject({
        label: 'View in Admin',
        url: 'https://app.genfeed.ai/admin/customers/organizations/o-1',
      });
    });

    it('leaves the admin button off when no app origin is configured', async () => {
      mockConfigService.get.mockReturnValue(undefined);
      const { service } = await createService();

      await service.sendLowCreditsAlert({ balance: 5, organizationId: 'o-1' });

      expect(lastSendPayload().components).toBeUndefined();
      expect(lastCard().url).toBeUndefined();
    });

    it('should send a critical alert when balance is zero', async () => {
      mockConfigService.get.mockReturnValue(undefined);
      const { service } = await createService();

      await service.sendLowCreditsAlert({
        balance: 0,
        organizationId: 'o-1',
        organizationLabel: 'Acme',
      });

      const card = lastCard();
      expect(card.color).toBe(0xff0000);
      expect(card.title).toBe('Credits Depleted');
      expect(card.description).toMatch(
        /^Acme has run out of credits\.\n```\n# Investigate depleted credits for Acme/,
      );
      expect(card.description?.endsWith('```')).toBe(true);
    });

    it('should log error when webhook send fails', async () => {
      mockSend.mockRejectedValue(new Error('send failed'));
      const { service } = await createService();

      await expect(
        service.sendLowCreditsAlert({ balance: 5, organizationId: 'o-1' }),
      ).rejects.toThrow();

      expect(mockLoggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('failed'),
        expect.any(Error),
      );
    });
  });

  describe('sendUserCreatedNotification', () => {
    function buttonOf(payload: WebhookMessageCreateOptions): {
      label: string;
      url: string;
    } {
      const row = payload.components?.[0] as unknown as {
        toJSON: () => { components: Array<{ label: string; url: string }> };
      };
      return row.toJSON().components[0];
    }

    it('should skip when webhook is unavailable', async () => {
      mockDiscordBotService.getUsersWebhook.mockResolvedValue(null);
      const { service } = await createService();

      await service.sendUserCreatedNotification({ id: 'u-1' });

      expect(mockSend).not.toHaveBeenCalled();
    });

    it('lays the signup out as summary, labelled fields and an admin button', async () => {
      const { service } = await createService();

      await service.sendUserCreatedNotification({
        avatar: 'https://cdn/avatar-user.png',
        email: 'jane@example.com',
        id: 'u-1',
        location: 'Lisbon, Portugal',
        name: 'Jane Doe',
        organizationLabel: 'Acme Studio',
      });

      const payload = lastSendPayload();
      expect(payload.embeds?.[0]).toMatchObject({
        color: 0x00ff00,
        description: '**Jane Doe** signed up.',
        fields: [
          { inline: true, name: 'Name', value: 'Jane Doe' },
          { inline: true, name: 'Email', value: 'jane@example.com' },
          { inline: true, name: 'Organization', value: 'Acme Studio' },
          { inline: true, name: 'Location', value: 'Lisbon, Portugal' },
        ],
        thumbnail: { url: 'https://cdn/avatar-user.png' },
        title: 'New User Signed Up',
        url: 'https://app.genfeed.ai/admin/customers/users/u-1',
      });
      expect(buttonOf(payload)).toMatchObject({
        label: 'View in Admin',
        url: 'https://app.genfeed.ai/admin/customers/users/u-1',
      });
    });

    it('shows the email once when the user has no name', async () => {
      const { service } = await createService();

      await service.sendUserCreatedNotification({
        email: 'katyarsherkhan@gmail.com',
        id: 'u-3',
      });

      const embed = lastSendPayload().embeds?.[0] as IDiscordEmbed;
      expect(embed.description).toBe('A new user signed up.');
      expect(embed.fields).toEqual([
        { inline: true, name: 'Email', value: 'katyarsherkhan@gmail.com' },
      ]);
    });

    it('should mark invited members and omit buttons without app url', async () => {
      mockConfigService.get.mockReturnValue(undefined);
      const { service } = await createService();

      await service.sendUserCreatedNotification({
        id: 'u-2',
        isInvited: true,
      });

      const payload = lastSendPayload();
      expect(payload.components).toBeUndefined();
      expect(payload.embeds?.[0]).toMatchObject({
        color: 0x5865f2,
        description: 'A new user joined a workspace.',
        title: 'Member Joined',
      });
    });

    it('should log error when webhook send fails', async () => {
      mockSend.mockRejectedValue(new Error('send failed'));
      const { service } = await createService();

      await expect(
        service.sendUserCreatedNotification({ id: 'u-1' }),
      ).rejects.toThrow();

      expect(mockLoggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('failed'),
        expect.any(Error),
      );
    });
  });

  describe('sendRevenueNotification (genfeedai/genfeed.ai#5313)', () => {
    function lastEmbed(): IDiscordEmbed {
      const embed = lastSendPayload().embeds?.[0] as IDiscordEmbed;
      expect(embed).toBeDefined();
      expect(embed.fields).toBeDefined();
      return embed;
    }

    function fieldValue(
      embed: IDiscordEmbed,
      name: string,
    ): string | undefined {
      return embed.fields?.find((field) => field.name === name)?.value;
    }

    it('formats a USD amount by dividing by 100 minor units', async () => {
      const { service } = await createService();

      await service.sendRevenueNotification({
        amountMinor: 4_500,
        currency: 'usd',
        organizationId: 'org_1',
        source: 'subscription_invoice',
      });

      const embed = lastEmbed();
      expect(fieldValue(embed, 'Amount')).toBe('$45.00');
    });

    it('formats a zero-decimal JPY amount without dividing by 100', async () => {
      const { service } = await createService();

      await service.sendRevenueNotification({
        amountMinor: 5_000,
        currency: 'jpy',
        organizationId: 'org_1',
        source: 'subscription_invoice',
      });

      const embed = lastEmbed();
      // JPY has no minor unit — Stripe's 5,000 already means ¥5,000, not ¥50.
      expect(fieldValue(embed, 'Amount')).toBe('¥5,000');
    });

    it('formats UGX using the standard two-decimal scale, per Stripe’s special case', async () => {
      const { service } = await createService();

      await service.sendRevenueNotification({
        amountMinor: 500,
        currency: 'ugx',
        organizationId: 'org_1',
        source: 'subscription_invoice',
      });

      const embed = lastEmbed();
      // UGX is a real-world zero-decimal currency, but Stripe's `amount` for
      // it stays two-decimal for backward compatibility: 500 means 5 UGX,
      // not 500 UGX (genfeedai/genfeed.ai#5313 review finding). Intl inserts
      // a non-breaking space (U+00A0) between an ISO currency code and the
      // amount, not a regular space.
      expect(fieldValue(embed, 'Amount')).toBe('UGX\u00a05');
    });

    it('formats ISK using the standard two-decimal scale, per Stripe’s special case', async () => {
      const { service } = await createService();

      await service.sendRevenueNotification({
        amountMinor: 500,
        currency: 'isk',
        organizationId: 'org_1',
        source: 'subscription_invoice',
      });

      const embed = lastEmbed();
      // Same backward-compatibility special case as UGX: 500 means 5 ISK.
      expect(fieldValue(embed, 'Amount')).toBe('ISK\u00a05');
    });

    it('formats a three-decimal KWD amount using a 1000 minor-unit scale', async () => {
      const { service } = await createService();

      await service.sendRevenueNotification({
        amountMinor: 1_500,
        currency: 'kwd',
        organizationId: 'org_1',
        source: 'subscription_invoice',
      });

      const embed = lastEmbed();
      // KWD has a three-digit minor unit — 1,500 means 1.500 KWD, not 15.00.
      expect(fieldValue(embed, 'Amount')).toBe('KWD\u00a01.500');
    });

    it('always shows the revenue source in the Source field, even with a plan label', async () => {
      const { service } = await createService();

      await service.sendRevenueNotification({
        amountMinor: 5_900,
        currency: 'usd',
        organizationId: 'org_1',
        planLabel: 'Pro',
        source: 'subscription_invoice',
      });

      const embed = lastEmbed();
      expect(fieldValue(embed, 'Source')).toBe('Subscription invoice');
      expect(fieldValue(embed, 'Plan')).toBe('Pro');
      expect(embed.description).toContain('Pro');
      expect(embed.description).toContain('Subscription invoice');
    });

    it('shows the formatted revenue source in Source and description when no plan label is known', async () => {
      const { service } = await createService();

      await service.sendRevenueNotification({
        amountMinor: 5_900,
        currency: 'usd',
        organizationId: 'org_1',
        source: 'credit_purchase',
      });

      const embed = lastEmbed();
      expect(fieldValue(embed, 'Source')).toBe('Credit purchase');
      expect(fieldValue(embed, 'Plan')).toBeUndefined();
      expect(embed.description).toContain('Credit purchase');
    });

    it('names the organization instead of its id when the name is known', async () => {
      const { service } = await createService();

      await service.sendRevenueNotification({
        amountMinor: 5_900,
        currency: 'usd',
        organizationId: 'org_1',
        organizationLabel: 'Katya Studio',
        source: 'credit_purchase',
      });

      expect(fieldValue(lastEmbed(), 'Organization')).toBe('Katya Studio');
    });
  });

  describe('sendBillingEventNotification', () => {
    function lastCard(): IDiscordEmbed {
      return lastSendPayload().embeds?.[0] as IDiscordEmbed;
    }

    it.each([
      {
        color: 0x2ecc71,
        description: 'Katya Studio subscribed to Scale.',
        event: { kind: 'subscription_created' as const, planLabel: 'Scale' },
        fields: [
          { inline: true, name: 'Organization', value: 'Katya Studio' },
          { inline: true, name: 'Plan', value: 'Scale' },
        ],
        title: 'New Subscription',
      },
      {
        color: 0xffa500,
        description: 'Katya Studio canceled their subscription (Scale).',
        event: { kind: 'subscription_canceled' as const, planLabel: 'Scale' },
        fields: [
          { inline: true, name: 'Organization', value: 'Katya Studio' },
          { inline: true, name: 'Plan', value: 'Scale' },
        ],
        title: 'Subscription Canceled',
      },
      {
        color: 0xff0000,
        description: 'A $499.00 payment from Katya Studio failed.',
        event: {
          amountMinor: 49_900,
          attemptCount: 2,
          currency: 'usd',
          kind: 'payment_failed' as const,
        },
        fields: [
          { inline: true, name: 'Organization', value: 'Katya Studio' },
          { inline: true, name: 'Amount', value: '$499.00' },
          { inline: true, name: 'Attempt', value: '2' },
        ],
        title: 'Payment Failed',
      },
      {
        color: 0xffa500,
        description: '$59.00 was refunded to Katya Studio.',
        event: {
          amountMinor: 5_900,
          currency: 'usd',
          kind: 'refund' as const,
        },
        fields: [
          { inline: true, name: 'Organization', value: 'Katya Studio' },
          { inline: true, name: 'Amount', value: '$59.00' },
        ],
        title: 'Refund Issued',
      },
      {
        color: 0xff0000,
        description: 'Katya Studio disputed a $59.00 payment.',
        event: {
          amountMinor: 5_900,
          currency: 'usd',
          kind: 'dispute' as const,
        },
        fields: [
          { inline: true, name: 'Organization', value: 'Katya Studio' },
          { inline: true, name: 'Amount', value: '$59.00' },
        ],
        title: 'Dispute Opened',
      },
    ])('posts the $title card', async (scenario) => {
      const { service } = await createService();

      await service.sendBillingEventNotification({
        ...scenario.event,
        organizationId: 'org-1',
        organizationLabel: 'Katya Studio',
      });

      const card = lastCard();
      expect(card).toMatchObject({
        color: scenario.color,
        fields: scenario.fields,
        title: scenario.title,
      });
      if (
        scenario.event.kind === 'payment_failed' ||
        scenario.event.kind === 'dispute'
      ) {
        expect(
          card.description?.startsWith(`${scenario.description}\n\`\`\`\n`),
        ).toBe(true);
        expect(card.description?.endsWith('```')).toBe(true);
      } else {
        expect(card.description).toBe(scenario.description);
        expect(card.description).not.toContain('```');
      }
    });

    it('names the organization by id when no name is known', async () => {
      const { service } = await createService();

      await service.sendBillingEventNotification({
        kind: 'subscription_created',
        organizationId: 'org-1',
      });

      expect(lastCard().description).toBe('org-1 subscribed.');
    });

    it('links the button to the admin organization page', async () => {
      const { service } = await createService();

      await service.sendBillingEventNotification({
        kind: 'subscription_created',
        organizationId: 'org-1',
      });

      const row = lastSendPayload().components?.[0] as unknown as {
        toJSON: () => { components: Array<{ label: string; url: string }> };
      };
      expect(row.toJSON().components[0]).toMatchObject({
        label: 'View in Admin',
        url: 'https://app.genfeed.ai/admin/customers/organizations/org-1',
      });
    });

    it('skips when the billing webhook is unavailable', async () => {
      mockDiscordBotService.getBillingWebhook.mockResolvedValue(null);
      const { service } = await createService();

      await service.sendBillingEventNotification({
        kind: 'refund',
        organizationId: 'org-1',
      });

      expect(mockSend).not.toHaveBeenCalled();
    });
  });

  describe('sendChannelTest billing', () => {
    it('tests the billing channel through the billing webhook', async () => {
      mockConfigService.get.mockImplementation((key: string) =>
        key === 'DISCORD_CHANNEL_ID_BILLING' ? 'billing-1' : undefined,
      );
      mockDiscordBotService.botReady = true;
      const { service } = await createService();

      await expect(service.sendChannelTest('billing')).resolves.toEqual({
        status: 'delivered',
      });
      expect(mockDiscordBotService.getBillingWebhook).toHaveBeenCalled();
    });
  });
});
