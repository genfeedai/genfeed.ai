import { EventEmitter } from 'node:events';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { DiscordBotAdapter } from '@api/services/bot-gateway/adapters/discord-bot.adapter';
import { SlackBotAdapter } from '@api/services/bot-gateway/adapters/slack-bot.adapter';
import { TelegramBotAdapter } from '@api/services/bot-gateway/adapters/telegram-bot.adapter';
import { WhatsappBotAdapter } from '@api/services/bot-gateway/adapters/whatsapp-bot.adapter';
import { BotGatewayController } from '@api/services/bot-gateway/bot-gateway.controller';
import { BotGatewayService } from '@api/services/bot-gateway/bot-gateway.service';
import { BotChatService } from '@api/services/bot-gateway/chat/bot-chat.service';
import { TelegramChatTransport } from '@api/services/bot-gateway/chat/telegram-chat.transport';
import { WhatsappChatTransport } from '@api/services/bot-gateway/chat/whatsapp-chat.transport';
import { DiscordChatInteractionsService } from '@api/services/bot-gateway/services/discord-chat-interactions.service';
import { SlackChatEventsService } from '@api/services/bot-gateway/services/slack-chat-events.service';
import { TelegramGroupConnectService } from '@api/services/bot-gateway/services/telegram-group-connect.service';
import {
  BotCommandType,
  BotInteractionType,
  BotResponseType,
  CredentialPlatform,
} from '@genfeedai/contracts';
import type {
  IBotPlatformAdapter,
  IBotResponse,
} from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { BadRequestException, HttpException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Request, Response } from 'express';

type MockAdapter = {
  [K in keyof IBotPlatformAdapter]: IBotPlatformAdapter[K] extends (
    ...args: infer A
  ) => infer R
    ? ReturnType<typeof vi.fn<(...args: A) => R>>
    : IBotPlatformAdapter[K];
};

const createMockAdapter = (): MockAdapter =>
  ({
    buildImmediateResponse: vi.fn().mockReturnValue({ type: 1 }),
    extractChatId: vi.fn().mockReturnValue('chat-123'),
    getInteractionType: vi.fn(),
    parseMessage: vi.fn(),
    platform: 'discord',
    sendFollowupMedia: vi.fn().mockResolvedValue(undefined),
    sendFollowupMessage: vi.fn().mockResolvedValue(undefined),
    validateSignature: vi.fn().mockResolvedValue(true),
  }) as unknown as MockAdapter;

interface MockBotGatewayService {
  getAdapter: ReturnType<typeof vi.fn>;
  handleInteraction: ReturnType<typeof vi.fn>;
  handlePing: ReturnType<typeof vi.fn>;
}

describe('BotGatewayController', () => {
  let controller: BotGatewayController;
  let botGatewayService: MockBotGatewayService;
  let discordAdapter: MockAdapter;
  let slackAdapter: MockAdapter;
  let telegramAdapter: MockAdapter & {
    parseGroupStart: ReturnType<typeof vi.fn>;
  };
  let groupConnect: { connect: ReturnType<typeof vi.fn> };
  let botChat: {
    handleMessage: ReturnType<typeof vi.fn>;
    handlePress: ReturnType<typeof vi.fn>;
  };
  let telegramChat: {
    readMessage: ReturnType<typeof vi.fn>;
    readPress: ReturnType<typeof vi.fn>;
  };
  let discordChat: { answer: ReturnType<typeof vi.fn> };
  let slackChat: {
    answer: ReturnType<typeof vi.fn>;
    removeInstallation: ReturnType<typeof vi.fn>;
  };
  let response: Response;
  let logger: { error: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    discordAdapter = createMockAdapter();
    slackAdapter = createMockAdapter();
    telegramAdapter = {
      ...createMockAdapter(),
      parseGroupStart: vi.fn().mockReturnValue(null),
    };
    groupConnect = { connect: vi.fn() };
    discordChat = { answer: vi.fn().mockResolvedValue(null) };
    slackChat = {
      answer: vi.fn().mockResolvedValue(null),
      removeInstallation: vi.fn().mockResolvedValue(false),
    };
    response = new EventEmitter() as unknown as Response;
    botChat = { handleMessage: vi.fn(), handlePress: vi.fn() };
    telegramChat = {
      readMessage: vi.fn().mockReturnValue(null),
      readPress: vi.fn().mockReturnValue(null),
    };

    const mockService: MockBotGatewayService = {
      getAdapter: vi.fn(),
      handleInteraction: vi.fn(),
      handlePing: vi.fn().mockReturnValue({ type: BotResponseType.PONG }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [BotGatewayController],
      providers: [
        { provide: ConfigService, useValue: { get: vi.fn() } },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
        { provide: BotGatewayService, useValue: mockService },
        { provide: DiscordBotAdapter, useValue: discordAdapter },
        { provide: DiscordChatInteractionsService, useValue: discordChat },
        { provide: SlackBotAdapter, useValue: slackAdapter },
        { provide: SlackChatEventsService, useValue: slackChat },
        { provide: TelegramBotAdapter, useValue: telegramAdapter },
        { provide: TelegramGroupConnectService, useValue: groupConnect },
        { provide: TelegramChatTransport, useValue: telegramChat },
        { provide: BotChatService, useValue: botChat },
        { provide: WhatsappBotAdapter, useValue: {} },
        { provide: WhatsappChatTransport, useValue: {} },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<BotGatewayController>(BotGatewayController);
    logger = module.get(LoggerService);
    botGatewayService = module.get(BotGatewayService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  // Discord

  describe('handleDiscordInteraction', () => {
    const makeReq = (rawBody?: Buffer) =>
      ({
        rawBody,
      }) as unknown as import('@nestjs/common').RawBodyRequest<Request>;

    it('throws BadRequestException when raw body is missing', async () => {
      await expect(
        controller.handleDiscordInteraction(
          makeReq(undefined),
          {},
          'sig',
          'ts',
          response,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException when signature headers are missing', async () => {
      await expect(
        controller.handleDiscordInteraction(
          makeReq(Buffer.from('body')),
          {},
          '',
          '',
          response,
        ),
      ).rejects.toThrow(BadRequestException);
      // Anyone can post here unsigned: a refused probe is not our error.
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('returns 401 when signature validation fails', async () => {
      discordAdapter.validateSignature.mockResolvedValue(false);

      await expect(
        controller.handleDiscordInteraction(
          makeReq(Buffer.from('body')),
          {},
          'bad-sig',
          '12345',
          response,
        ),
      ).rejects.toThrow(HttpException);
    });

    it('responds to PING interaction', async () => {
      discordAdapter.validateSignature.mockResolvedValue(true);
      discordAdapter.getInteractionType.mockReturnValue(
        BotInteractionType.PING,
      );

      const result = await controller.handleDiscordInteraction(
        makeReq(Buffer.from('body')),
        { type: 1 },
        'valid-sig',
        '12345',
        response,
      );

      expect(botGatewayService.handlePing).toHaveBeenCalledWith('discord');
      expect(result).toEqual({ type: BotResponseType.PONG });
    });

    it('handles APPLICATION_COMMAND with deferred response', async () => {
      discordAdapter.validateSignature.mockResolvedValue(true);
      discordAdapter.getInteractionType.mockReturnValue(
        BotInteractionType.APPLICATION_COMMAND,
      );
      discordAdapter.buildImmediateResponse.mockReturnValue({ type: 5 });

      const deferredResponse: IBotResponse = {
        message: 'Generating...',
        type: 'deferred',
      };
      botGatewayService.handleInteraction.mockResolvedValue(deferredResponse);

      const result = await controller.handleDiscordInteraction(
        makeReq(Buffer.from('body')),
        { type: 2 },
        'valid-sig',
        '12345',
        response,
      );

      expect(discordAdapter.buildImmediateResponse).toHaveBeenCalledWith(
        BotResponseType.DEFERRED_CHANNEL_MESSAGE,
      );
      expect(result).toEqual({ type: 5 });
    });

    it('handles APPLICATION_COMMAND with text response', async () => {
      discordAdapter.validateSignature.mockResolvedValue(true);
      discordAdapter.getInteractionType.mockReturnValue(
        BotInteractionType.APPLICATION_COMMAND,
      );
      discordAdapter.buildImmediateResponse.mockReturnValue({
        data: { content: 'Hello' },
        type: 4,
      });

      const textResponse: IBotResponse = {
        message: 'Hello',
        type: 'text',
      };
      botGatewayService.handleInteraction.mockResolvedValue(textResponse);

      const result = await controller.handleDiscordInteraction(
        makeReq(Buffer.from('body')),
        { type: 2 },
        'valid-sig',
        '12345',
        response,
      );

      expect(discordAdapter.buildImmediateResponse).toHaveBeenCalledWith(
        BotResponseType.CHANNEL_MESSAGE,
        'Hello',
        textResponse,
      );
      expect(result).toEqual({ data: { content: 'Hello' }, type: 4 });
    });

    it('handles APPLICATION_COMMAND with media response', async () => {
      discordAdapter.validateSignature.mockResolvedValue(true);
      discordAdapter.getInteractionType.mockReturnValue(
        BotInteractionType.APPLICATION_COMMAND,
      );

      const mediaResponse: IBotResponse = {
        mediaType: 'image',
        mediaUrl: 'https://cdn.example.com/img.png',
        message: 'Here you go',
        type: 'media',
      };
      botGatewayService.handleInteraction.mockResolvedValue(mediaResponse);

      const result = await controller.handleDiscordInteraction(
        makeReq(Buffer.from('body')),
        { type: 2 },
        'valid-sig',
        '12345',
        response,
      );

      expect(result).toEqual({
        data: {
          content: 'Here you go',
          embeds: [{ image: { url: 'https://cdn.example.com/img.png' } }],
        },
        type: BotResponseType.CHANNEL_MESSAGE,
      });
    });

    it('returns unsupported message for unknown interaction type', async () => {
      discordAdapter.validateSignature.mockResolvedValue(true);
      discordAdapter.getInteractionType.mockReturnValue(null);

      const result = await controller.handleDiscordInteraction(
        makeReq(Buffer.from('body')),
        { type: 99 },
        'valid-sig',
        '12345',
        response,
      );

      expect(discordAdapter.buildImmediateResponse).toHaveBeenCalledWith(
        BotResponseType.CHANNEL_MESSAGE,
        'Unsupported interaction type',
      );
      expect(result).toBeDefined();
    });
  });

  // Telegram

  describe('handleTelegramEvent', () => {
    const makeReq = (rawBody?: Buffer) =>
      ({
        rawBody,
      }) as unknown as import('@nestjs/common').RawBodyRequest<Request>;

    it('rejects invalid webhook secret', async () => {
      telegramAdapter.validateSignature.mockResolvedValue(false);

      await expect(
        controller.handleTelegramEvent(
          makeReq(Buffer.from('{}')),
          {},
          'bad-token',
        ),
      ).rejects.toThrow(HttpException);
    });

    it('returns ok for non-command interactions', async () => {
      telegramAdapter.validateSignature.mockResolvedValue(true);
      telegramAdapter.getInteractionType.mockReturnValue(null);

      const result = await controller.handleTelegramEvent(
        makeReq(Buffer.from('{}')),
        {},
        'valid-token',
      );

      expect(result).toEqual({ ok: true });
      expect(botGatewayService.handleInteraction).not.toHaveBeenCalled();
    });

    it('passes the connect link on to the chat', async () => {
      const link = { label: 'Open', url: 'https://app.example.com/x' };
      telegramAdapter.validateSignature.mockResolvedValue(true);
      telegramAdapter.getInteractionType.mockReturnValue(
        BotInteractionType.APPLICATION_COMMAND,
      );
      telegramAdapter.parseMessage.mockReturnValue({
        chatId: 'chat-123',
        command: BotCommandType.LINK,
        platform: CredentialPlatform.TELEGRAM,
        platformUserId: '42',
      });
      botGatewayService.handleInteraction.mockResolvedValue({
        isPrivate: true,
        link,
        message: 'Connect',
        type: 'text',
      });

      await controller.handleTelegramEvent(
        makeReq(Buffer.from('{}')),
        {},
        'valid-token',
      );

      expect(telegramAdapter.sendFollowupMessage).toHaveBeenCalledWith(
        '',
        'chat-123',
        'Connect',
        link,
      );
    });
  });

  describe('talking to the agent in Telegram', () => {
    const request = {
      rawBody: Buffer.from('{}'),
    } as unknown as import('@nestjs/common').RawBodyRequest<Request>;
    const message = {
      messageId: '7',
      platform: CredentialPlatform.TELEGRAM,
      remoteUserId: '42',
      text: 'Make a post',
    };
    const press = {
      data: 'token:0',
      platform: CredentialPlatform.TELEGRAM,
      pressId: 'press-1',
      remoteUserId: '42',
    };

    it('hands a plain message to the agent, not to the commands', async () => {
      telegramChat.readMessage.mockReturnValue(message);

      expect(
        await controller.handleTelegramEvent(request, {}, 'valid'),
      ).toEqual({ ok: true });
      expect(botChat.handleMessage).toHaveBeenCalledWith(message);
      expect(botGatewayService.handleInteraction).not.toHaveBeenCalled();
    });

    it('hands a button press to the agent', async () => {
      telegramChat.readPress.mockReturnValue(press);

      expect(
        await controller.handleTelegramEvent(request, {}, 'valid'),
      ).toEqual({ ok: true });
      expect(botChat.handlePress).toHaveBeenCalledWith(press);
    });

    it('fails the update when the message was not taken, so it comes again', async () => {
      telegramChat.readMessage.mockReturnValue(message);
      botChat.handleMessage.mockRejectedValue(new Error('database down'));

      await expect(
        controller.handleTelegramEvent(request, {}, 'valid'),
      ).rejects.toThrow('database down');
    });

    it('reads nothing when the webhook secret is wrong', async () => {
      telegramChat.readMessage.mockReturnValue(message);
      telegramChat.readPress.mockReturnValue(press);
      telegramAdapter.validateSignature.mockResolvedValue(false);

      await expect(
        controller.handleTelegramEvent(request, {}, 'wrong'),
      ).rejects.toThrow(HttpException);
      expect(botChat.handleMessage).not.toHaveBeenCalled();
      expect(botChat.handlePress).not.toHaveBeenCalled();
    });
  });

  describe('connecting a Telegram group', () => {
    const request = {
      rawBody: Buffer.from('{}'),
    } as unknown as import('@nestjs/common').RawBodyRequest<Request>;
    const start = { chatId: '-100123', code: 'code', senderId: '99' };

    beforeEach(() => {
      telegramAdapter.parseGroupStart.mockReturnValue(start);
    });

    it('answers in the group and never reads it as an account link', async () => {
      groupConnect.connect.mockResolvedValue('Connected.');

      expect(
        await controller.handleTelegramEvent(request, {}, 'valid'),
      ).toEqual({ ok: true });
      expect(telegramAdapter.sendFollowupMessage).toHaveBeenCalledWith(
        '',
        '-100123',
        'Connected.',
      );
      expect(botGatewayService.handleInteraction).not.toHaveBeenCalled();
    });

    it('sends nothing when there is nothing to answer', async () => {
      groupConnect.connect.mockResolvedValue(null);

      expect(
        await controller.handleTelegramEvent(request, {}, 'valid'),
      ).toEqual({ ok: true });
      expect(telegramAdapter.sendFollowupMessage).not.toHaveBeenCalled();
    });

    it('accepts the update when only the reply fails', async () => {
      groupConnect.connect.mockResolvedValue('Connected.');
      telegramAdapter.sendFollowupMessage.mockRejectedValue(new Error('down'));

      expect(
        await controller.handleTelegramEvent(request, {}, 'valid'),
      ).toEqual({ ok: true });
    });

    it('connects nothing when the webhook secret is wrong', async () => {
      telegramAdapter.validateSignature.mockResolvedValue(false);

      await expect(
        controller.handleTelegramEvent(request, {}, 'wrong'),
      ).rejects.toThrow(HttpException);
      expect(groupConnect.connect).not.toHaveBeenCalled();
    });
  });

  describe('talking to the agent in Discord', () => {
    const signed = () =>
      ({
        rawBody: Buffer.from('body'),
      }) as unknown as import('@nestjs/common').RawBodyRequest<Request>;

    beforeEach(() => {
      discordAdapter.validateSignature.mockResolvedValue(true);
      discordAdapter.getInteractionType.mockReturnValue(
        BotInteractionType.APPLICATION_COMMAND,
      );
    });

    it('answers Discord first and only then asks the agent', async () => {
      const steps: string[] = [];
      discordChat.answer.mockResolvedValue({
        afterReply: async () => {
          steps.push('agent');
        },
        reply: { data: { flags: 64 }, type: 5 },
      });

      const reply = await controller.handleDiscordInteraction(
        signed(),
        { type: 2 },
        'valid-sig',
        '12345',
        response,
      );
      steps.push('answered');
      response.emit('finish');
      await Promise.resolve();

      expect(reply).toEqual({ data: { flags: 64 }, type: 5 });
      expect(steps).toEqual(['answered', 'agent']);
      expect(botGatewayService.handleInteraction).not.toHaveBeenCalled();
    });

    it('keeps the answer when the agent fails afterwards', async () => {
      discordChat.answer.mockResolvedValue({
        afterReply: () => Promise.reject(new Error('agent down')),
        reply: { type: 6 },
      });

      await expect(
        controller.handleDiscordInteraction(
          signed(),
          { type: 3 },
          'valid-sig',
          '12345',
          response,
        ),
      ).resolves.toEqual({ type: 6 });
      response.emit('finish');
      await new Promise((resolve) => setImmediate(resolve));

      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('Discord chat failed'),
        expect.any(Error),
      );
    });

    it('reads nothing when the signature is wrong', async () => {
      discordAdapter.validateSignature.mockResolvedValue(false);

      await expect(
        controller.handleDiscordInteraction(
          signed(),
          { type: 2 },
          'bad-sig',
          '12345',
          response,
        ),
      ).rejects.toThrow(HttpException);
      expect(discordChat.answer).not.toHaveBeenCalled();
    });

    it('leaves the other commands to the old Discord commands', async () => {
      botGatewayService.handleInteraction.mockResolvedValue({
        message: 'Hello',
        type: 'text',
      });

      await controller.handleDiscordInteraction(
        signed(),
        { type: 2 },
        'valid-sig',
        '12345',
        response,
      );

      expect(botGatewayService.handleInteraction).toHaveBeenCalledWith(
        CredentialPlatform.DISCORD,
        { type: 2 },
      );
    });
  });

  // Slack

  describe('handleSlackEvent', () => {
    const makeReq = (rawBody?: Buffer) =>
      ({
        rawBody,
      }) as unknown as import('@nestjs/common').RawBodyRequest<Request>;

    it('refuses a URL challenge whose signature does not check out', async () => {
      slackAdapter.validateSignature.mockResolvedValue(false);

      await expect(
        controller.handleSlackEvent(
          makeReq(Buffer.from('{}')),
          { challenge: 'abc123', type: 'url_verification' },
          'v0=forged',
          '12345',
          response,
        ),
      ).rejects.toThrow(HttpException);
    });

    it('refuses a URL challenge that comes without its signed body', async () => {
      await expect(
        controller.handleSlackEvent(
          makeReq(undefined),
          { challenge: 'abc123', type: 'url_verification' },
          '',
          '',
          response,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('refuses an unsigned request without reporting an error', async () => {
      await expect(
        controller.handleSlackEvent(
          makeReq(Buffer.from('{}')),
          { type: 'event_callback' },
          '',
          '',
          response,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(slackAdapter.validateSignature).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('answers a signed URL challenge', async () => {
      const result = await controller.handleSlackEvent(
        makeReq(Buffer.from('{}')),
        { challenge: 'abc123', type: 'url_verification' },
        'v0=valid',
        '12345',
        response,
      );

      expect(result).toEqual({ challenge: 'abc123' });
      expect(slackChat.answer).not.toHaveBeenCalled();
    });

    it('acknowledges a chat event at once and does the work after the reply', async () => {
      const afterReply = vi.fn().mockResolvedValue(undefined);
      slackChat.answer.mockResolvedValue({ afterReply });
      const event = { event: { type: 'message' }, type: 'event_callback' };

      const result = await controller.handleSlackEvent(
        makeReq(Buffer.from('{}')),
        event,
        'v0=valid',
        '12345',
        response,
      );

      expect(result).toEqual({ ok: true });
      expect(slackChat.answer).toHaveBeenCalledWith(event);
      expect(afterReply).not.toHaveBeenCalled();
      response.emit('finish');
      expect(afterReply).toHaveBeenCalledTimes(1);
      expect(botGatewayService.handleInteraction).not.toHaveBeenCalled();
    });

    it('reads a button press from the JSON in the form payload', async () => {
      const press = { actions: [], type: 'block_actions' };

      await controller.handleSlackEvent(
        makeReq(Buffer.from('payload=...')),
        { payload: JSON.stringify(press) },
        'v0=valid',
        '12345',
        response,
      );

      expect(slackChat.answer).toHaveBeenCalledWith(press);
    });

    it('rejects a form payload that is not JSON', async () => {
      await expect(
        controller.handleSlackEvent(
          makeReq(Buffer.from('payload=x')),
          { payload: '{not json' },
          'v0=valid',
          '12345',
          response,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('sends a slash command down the command path', async () => {
      slackAdapter.getInteractionType.mockReturnValue(
        BotInteractionType.APPLICATION_COMMAND,
      );
      botGatewayService.handleInteraction.mockResolvedValue({
        message: 'Done',
        type: 'text',
      });
      const command = { command: '/genfeed', text: 'status' };

      await controller.handleSlackEvent(
        makeReq(Buffer.from('command=%2Fgenfeed')),
        command,
        'v0=valid',
        '12345',
        response,
      );

      expect(botGatewayService.handleInteraction).toHaveBeenCalledWith(
        CredentialPlatform.SLACK,
        command,
      );
    });
  });
});
