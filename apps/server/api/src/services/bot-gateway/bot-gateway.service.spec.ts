import { BotAccountLinksService } from '@api/services/bot-account-links/bot-account-links.service';
import { DiscordBotAdapter } from '@api/services/bot-gateway/adapters/discord-bot.adapter';
import type { MessengerBotAdapter } from '@api/services/bot-gateway/adapters/messenger-bot.adapter';
import { SlackBotAdapter } from '@api/services/bot-gateway/adapters/slack-bot.adapter';
import { TelegramBotAdapter } from '@api/services/bot-gateway/adapters/telegram-bot.adapter';
import { WhatsappBotAdapter } from '@api/services/bot-gateway/adapters/whatsapp-bot.adapter';
import { BotGatewayService } from '@api/services/bot-gateway/bot-gateway.service';
import { BotGenerationService } from '@api/services/bot-gateway/services/bot-generation.service';
import { BotPlatformAdapterRegistryService } from '@api/services/bot-gateway/services/bot-platform-adapter-registry.service';
import {
  BotCommandType,
  BotResponseType,
  CredentialPlatform,
} from '@genfeedai/contracts';
import type {
  IBotMessage,
  IBotPlatformAdapter,
  IBotResolvedUser,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';

type MockAdapter = {
  [K in keyof IBotPlatformAdapter]: ReturnType<typeof vi.fn>;
};

const createMockAdapter = (): MockAdapter => ({
  buildImmediateResponse: vi.fn().mockReturnValue({ type: 1 }),
  getInteractionType: vi.fn(),
  parseMessage: vi.fn(),
  platform: vi.fn(),
  sendFollowupMedia: vi.fn().mockResolvedValue(undefined),
  sendFollowupMessage: vi.fn().mockResolvedValue(undefined),
  validateSignature: vi.fn().mockResolvedValue(true),
});

const CONNECT_URL = 'https://app.example.com/oauth/chat?code=abc';

const ACCOUNT = {
  brandId: 'b-1',
  linkId: 'link-1',
  organizationId: 'org-1',
  userId: 'u-1',
};

const createAccountLinks = () => ({
  claimFromChat: vi.fn(),
  listBrands: vi.fn().mockResolvedValue([
    { id: 'b-1', label: 'First' },
    { id: 'b-2', label: 'Second_Brand' },
  ]),
  resolve: vi.fn().mockResolvedValue(null),
  setConversation: vi.fn(),
  startFromChat: vi.fn().mockResolvedValue({ url: CONNECT_URL }),
  unlinkFromChat: vi.fn(),
});

interface MockGenerationService {
  checkCredits: ReturnType<typeof vi.fn>;
  triggerGeneration: ReturnType<typeof vi.fn>;
}

describe('BotGatewayService', () => {
  let service: BotGatewayService;
  let discordAdapter: MockAdapter;
  let accountLinks: ReturnType<typeof createAccountLinks>;
  let generationService: MockGenerationService;

  beforeEach(async () => {
    discordAdapter = createMockAdapter();
    const slackAdapter = createMockAdapter();
    const telegramAdapter = createMockAdapter();

    accountLinks = createAccountLinks();

    const mockGeneration: MockGenerationService = {
      checkCredits: vi.fn(),
      triggerGeneration: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BotGatewayService,
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
        {
          provide: BotPlatformAdapterRegistryService,
          useValue: new BotPlatformAdapterRegistryService(
            discordAdapter as unknown as DiscordBotAdapter,
            {} as MessengerBotAdapter,
            slackAdapter as unknown as SlackBotAdapter,
            telegramAdapter as unknown as TelegramBotAdapter,
            {} as WhatsappBotAdapter,
          ),
        },
        {
          provide: BotAccountLinksService,
          useValue: accountLinks,
        },
        {
          provide: BotGenerationService,
          useValue: mockGeneration,
        },
      ],
    }).compile();

    service = module.get<BotGatewayService>(BotGatewayService);
    generationService = module.get(BotGenerationService);
  });

  const send = (message: Partial<IBotMessage>) => {
    discordAdapter.parseMessage.mockReturnValue({
      chatId: 'ch-1',
      platform: CredentialPlatform.DISCORD,
      platformUserId: 'remote-1',
      ...message,
    });
    return service.handleInteraction(CredentialPlatform.DISCORD, {});
  };

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // getAdapter

  describe('getAdapter', () => {
    it('returns the discord adapter', () => {
      const adapter = service.getAdapter(CredentialPlatform.DISCORD);
      expect(adapter).toBeDefined();
    });

    it('returns undefined for unsupported platform', () => {
      const adapter = service.getAdapter(CredentialPlatform.MASTODON);
      expect(adapter).toBeUndefined();
    });
  });

  // handlePing

  describe('handlePing', () => {
    it('returns PONG response for discord', () => {
      discordAdapter.buildImmediateResponse.mockReturnValue({
        type: BotResponseType.PONG,
      });

      const result = service.handlePing(CredentialPlatform.DISCORD);

      expect(discordAdapter.buildImmediateResponse).toHaveBeenCalledWith(
        BotResponseType.PONG,
      );
      expect(result).toEqual({ type: BotResponseType.PONG });
    });

    it('throws HttpException for unsupported platform', () => {
      expect(() => service.handlePing(CredentialPlatform.MASTODON)).toThrow(
        HttpException,
      );
    });
  });

  // handleInteraction

  describe('handleInteraction', () => {
    it('throws HttpException for unsupported platform', async () => {
      await expect(
        service.handleInteraction(CredentialPlatform.MASTODON, {}),
      ).rejects.toThrow(HttpException);
    });

    it('returns error when message cannot be parsed', async () => {
      discordAdapter.parseMessage.mockResolvedValue(null);

      const result = await service.handleInteraction(
        CredentialPlatform.DISCORD,
        {},
      );

      expect(result.type).toBe('error');
      expect(result.message).toContain('Could not understand');
    });

    it('returns error for unknown command', async () => {
      const msg: IBotMessage = {
        chatId: 'ch-1',
        command: 'unknown-cmd' as BotCommandType,
        platform: CredentialPlatform.DISCORD,
        platformUserId: 'u-1',
      };
      discordAdapter.parseMessage.mockResolvedValue(msg);

      const result = await service.handleInteraction(
        CredentialPlatform.DISCORD,
        {},
      );

      expect(result.type).toBe('error');
      expect(result.message).toBe('Unknown command');
    });

    it('returns text when prompt is missing for generation command', async () => {
      const msg: IBotMessage = {
        chatId: 'ch-1',
        command: BotCommandType.PROMPT_IMAGE,
        platform: CredentialPlatform.DISCORD,
        platformUserId: 'u-1',
        prompt: '',
      };
      discordAdapter.parseMessage.mockResolvedValue(msg);

      const result = await service.handleInteraction(
        CredentialPlatform.DISCORD,
        {},
      );

      expect(result.type).toBe('text');
      expect(result.message).toContain('provide a prompt');
    });

    it('offers a private one-time link to a sender who is not connected', async () => {
      const result = await send({
        command: BotCommandType.PROMPT_IMAGE,
        prompt: 'a cat',
      });

      expect(result).toMatchObject({
        isPrivate: true,
        link: { label: 'Connect to Genfeed', url: CONNECT_URL },
        type: 'text',
      });
      expect(result.message).toContain('Discord');
    });

    it('never shows the link in a chat other people read', async () => {
      const result = await send({
        command: BotCommandType.STATUS,
        isSharedChat: true,
      });

      expect(result.link).toBeUndefined();
      expect(result.message).toContain('private chat');
      expect(accountLinks.startFromChat).not.toHaveBeenCalled();
    });

    it('returns insufficient credits message', async () => {
      const resolvedUser: IBotResolvedUser = {
        brandId: 'b-1',
        organizationId: 'org-1',
        userId: 'u-1',
      };
      const msg: IBotMessage = {
        chatId: 'ch-1',
        command: BotCommandType.PROMPT_IMAGE,
        platform: CredentialPlatform.DISCORD,
        platformUserId: 'u-1',
        prompt: 'a cat',
      };
      discordAdapter.parseMessage.mockResolvedValue(msg);
      accountLinks.resolve.mockResolvedValue(resolvedUser);
      generationService.triggerGeneration.mockRejectedValue(
        new HttpException(
          {
            detail: 'Insufficient credits: 10 required, 5 available',
            title: 'Insufficient credits',
          },
          402,
        ),
      );

      const result = await service.handleInteraction(
        CredentialPlatform.DISCORD,
        {},
      );

      expect(result.type).toBe('text');
      expect(result.message).toContain('Insufficient credits');
      expect(result.message).toContain('5');
    });

    it('triggers generation and returns deferred response', async () => {
      const resolvedUser: IBotResolvedUser = {
        brandId: 'b-1',
        organizationId: 'org-1',
        userId: 'u-1',
      };
      const msg: IBotMessage = {
        applicationId: 'app-1',
        chatId: 'ch-1',
        command: BotCommandType.PROMPT_IMAGE,
        interactionToken: 'tok-1',
        platform: CredentialPlatform.DISCORD,
        platformUserId: 'u-1',
        prompt: 'a beautiful sunset',
      };
      discordAdapter.parseMessage.mockResolvedValue(msg);
      accountLinks.resolve.mockResolvedValue(resolvedUser);
      generationService.triggerGeneration.mockResolvedValue({
        ingredientId: 'ing-1',
        message: 'Generating your image...',
      });

      const result = await service.handleInteraction(
        CredentialPlatform.DISCORD,
        {},
      );

      expect(result.type).toBe('deferred');
      expect(generationService.triggerGeneration).toHaveBeenCalledWith(
        resolvedUser,
        BotCommandType.PROMPT_IMAGE,
        'a beautiful sunset',
        expect.objectContaining({
          applicationId: 'app-1',
          chatId: 'ch-1',
          interactionToken: 'tok-1',
          platform: CredentialPlatform.DISCORD,
        }),
      );
    });

    it('returns error when generation throws', async () => {
      const resolvedUser: IBotResolvedUser = {
        brandId: 'b-1',
        organizationId: 'org-1',
        userId: 'u-1',
      };
      const msg: IBotMessage = {
        chatId: 'ch-1',
        command: BotCommandType.PROMPT_VIDEO,
        platform: CredentialPlatform.DISCORD,
        platformUserId: 'u-1',
        prompt: 'a dancing cat',
      };
      discordAdapter.parseMessage.mockResolvedValue(msg);
      accountLinks.resolve.mockResolvedValue(resolvedUser);
      generationService.triggerGeneration.mockRejectedValue(
        new Error('GPU unavailable'),
      );

      const result = await service.handleInteraction(
        CredentialPlatform.DISCORD,
        {},
      );

      expect(result.type).toBe('error');
      expect(result.message).toContain('Failed to start generation');
    });

    it('generates for the brand named in the command', async () => {
      accountLinks.resolve.mockResolvedValue(ACCOUNT);
      generationService.triggerGeneration.mockImplementation(
        async (user: IBotResolvedUser) => ({
          ingredientId: 'ing-1',
          message: `for ${user.brandId}`,
        }),
      );

      const result = await send({
        brandName: 'second_brand',
        command: BotCommandType.PROMPT_IMAGE,
        prompt: 'a cat',
      });

      expect(result).toEqual({ message: 'for b-2', type: 'deferred' });
    });

    it('does not fall back to another brand when the name is unknown', async () => {
      accountLinks.resolve.mockResolvedValue(ACCOUNT);

      const result = await send({
        brandName: 'Nope',
        command: BotCommandType.PROMPT_IMAGE,
        prompt: 'a cat',
      });

      expect(result.type).toBe('text');
      expect(result.message).toContain('Brand "Nope" not found');
      expect(result.message).toContain('Second_Brand');
      expect(generationService.triggerGeneration).not.toHaveBeenCalled();
    });

    it('accepts the brand that is already active', async () => {
      accountLinks.resolve.mockResolvedValue(ACCOUNT);

      const result = await send({
        brandName: 'first',
        command: BotCommandType.SET_BRAND,
      });

      expect(result.message).toContain('First');
      expect(result.message).not.toContain('not found');
    });

    it('keeps the chosen brand and starts a new conversation for it', async () => {
      accountLinks.resolve.mockResolvedValue(ACCOUNT);

      const result = await send({
        brandName: 'second_brand',
        command: BotCommandType.SET_BRAND,
      });

      expect(result.message).toContain('Second_Brand');
      expect(accountLinks.setConversation).toHaveBeenCalledWith(ACCOUNT, {
        brandId: 'b-2',
        threadId: null,
      });
    });

    it('keeps no brand the person cannot use', async () => {
      accountLinks.resolve.mockResolvedValue(ACCOUNT);

      await send({ brandName: 'other', command: BotCommandType.SET_BRAND });

      expect(accountLinks.setConversation).not.toHaveBeenCalled();
    });

    it('leaves the conversation on /new and keeps the brand', async () => {
      accountLinks.resolve.mockResolvedValue(ACCOUNT);

      const result = await send({ command: BotCommandType.NEW_CONVERSATION });

      expect(result.message).toContain('New conversation started');
      expect(accountLinks.setConversation).toHaveBeenCalledWith(ACCOUNT, {
        threadId: null,
      });
    });

    it('asks an unknown sender of /new to connect', async () => {
      const result = await send({ command: BotCommandType.NEW_CONVERSATION });

      expect(result.link?.url).toBe(CONNECT_URL);
      expect(accountLinks.setConversation).not.toHaveBeenCalled();
    });

    it('reports credits and marks the active brand', async () => {
      accountLinks.resolve.mockResolvedValue(ACCOUNT);
      generationService.checkCredits.mockResolvedValue({ balance: 42 });

      const result = await send({ command: BotCommandType.STATUS });

      expect(result.message).toContain('Credits: 42');
      expect(result.message).toContain('• First (active)');
      expect(result.message).toContain('• Second_Brand');
    });

    it('lets a lookup failure surface instead of reading it as not connected', async () => {
      accountLinks.resolve.mockRejectedValue(new Error('database down'));

      await expect(send({ command: BotCommandType.STATUS })).rejects.toThrow(
        'database down',
      );
    });
  });

  describe('linking commands', () => {
    it('gives /link a private connect button', async () => {
      const result = await send({ command: BotCommandType.LINK });

      expect(result).toMatchObject({
        isPrivate: true,
        link: { url: CONNECT_URL },
      });
    });

    it('tells a connected sender how to disconnect', async () => {
      accountLinks.resolve.mockResolvedValue(ACCOUNT);

      const result = await send({ command: BotCommandType.LINK });

      expect(result.link).toBeUndefined();
      expect(result.message).toContain('/unlink');
    });

    it.each([
      [{ organizationLabel: 'Acme', status: 'claimed' }, 'for Acme'],
      [{ status: 'connected-elsewhere' }, 'another Genfeed account'],
      [{ status: 'expired' }, 'expired'],
    ])('answers a code from Genfeed: %o', async (claim, expected) => {
      accountLinks.claimFromChat.mockResolvedValue(claim);

      const result = await send({
        command: BotCommandType.LINK,
        linkCode: 'a'.repeat(48),
      });

      expect(result.message).toContain(expected);
      expect(result.isPrivate).toBe(true);
    });

    it('does not spend a code sent in a shared chat', async () => {
      const result = await send({
        command: BotCommandType.LINK,
        isSharedChat: true,
        linkCode: 'a'.repeat(48),
      });

      expect(result.message).toContain('private chat');
      expect(accountLinks.claimFromChat).not.toHaveBeenCalled();
    });

    it.each([
      [true, 'Disconnected'],
      [false, 'not connected'],
    ])('answers /unlink when a link existed: %s', async (existed, expected) => {
      accountLinks.unlinkFromChat.mockResolvedValue(existed);

      const result = await send({ command: BotCommandType.UNLINK });

      expect(result.message).toContain(expected);
    });
  });
});
