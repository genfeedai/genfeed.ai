import { TelegramBotAdapter } from '@api/services/bot-gateway/adapters/telegram-bot.adapter';
import {
  BotCommandType,
  BotInteractionType,
  BotResponseType,
  CredentialPlatform,
} from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import { Test, type TestingModule } from '@nestjs/testing';
import { of } from 'rxjs';
import type { Mock } from 'vitest';

const makeUpdate = (text?: string, chatId = '12345', fromId = '99') => ({
  message: {
    chat: { id: chatId, type: 'private' },
    from: { id: fromId },
    text,
  },
  update_id: 1,
});

const makeGroupUpdate = (text: string, type = 'supergroup') => ({
  message: {
    chat: { id: -100123, title: 'Acme Team', type },
    from: { id: 99 },
    text,
  },
  update_id: 1,
});

describe('TelegramBotAdapter', () => {
  let adapter: TelegramBotAdapter;
  let configService: { get: Mock<(key: string) => string | undefined> };
  let httpService: vi.Mocked<Pick<HttpService, 'post'>>;
  let loggerService: vi.Mocked<Pick<LoggerService, 'log' | 'warn' | 'error'>>;

  const BOT_TOKEN = 'test-bot-token-abc';
  const WEBHOOK_SECRET = 'webhook-secret-xyz';

  beforeEach(async () => {
    configService = {
      get: vi.fn((key: string) => {
        if (key === 'TELEGRAM_BOT_TOKEN') return BOT_TOKEN;
        if (key === 'TELEGRAM_BOT_USERNAME') return '@Genfeed_Bot';
        if (key === 'TELEGRAM_WEBHOOK_SECRET') return WEBHOOK_SECRET;
        return undefined;
      }),
    };
    httpService = { post: vi.fn().mockReturnValue(of({ data: {} })) };
    loggerService = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TelegramBotAdapter,
        { provide: ConfigService, useValue: configService },
        { provide: HttpService, useValue: httpService },
        { provide: LoggerService, useValue: loggerService },
      ],
    }).compile();

    adapter = module.get<TelegramBotAdapter>(TelegramBotAdapter);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(adapter).toBeDefined();
  });

  it('has platform = TELEGRAM', () => {
    expect(adapter.platform).toBe(CredentialPlatform.TELEGRAM);
  });

  describe('validateSignature', () => {
    it('returns true for matching secret', () => {
      expect(adapter.validateSignature('', WEBHOOK_SECRET)).toBe(true);
    });

    it('returns false for wrong secret', () => {
      expect(adapter.validateSignature('', 'wrong-secret')).toBe(false);
    });

    it('returns false for empty signature when secret is configured', () => {
      expect(adapter.validateSignature('', '')).toBe(false);
    });

    it('fails closed when webhookSecret not configured', async () => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'TELEGRAM_BOT_TOKEN') return BOT_TOKEN;
        return undefined;
      });
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          TelegramBotAdapter,
          { provide: ConfigService, useValue: configService },
          { provide: HttpService, useValue: httpService },
          { provide: LoggerService, useValue: loggerService },
        ],
      }).compile();
      const noSecretAdapter =
        module.get<TelegramBotAdapter>(TelegramBotAdapter);
      expect(noSecretAdapter.validateSignature('body', 'anything')).toBe(false);
    });
  });

  describe('getInteractionType', () => {
    it('returns APPLICATION_COMMAND for slash commands', () => {
      expect(adapter.getInteractionType(makeUpdate('/status'))).toBe(
        BotInteractionType.APPLICATION_COMMAND,
      );
    });

    it('returns null for plain text messages', () => {
      expect(adapter.getInteractionType(makeUpdate('hello'))).toBeNull();
    });

    it('returns null when no text', () => {
      expect(adapter.getInteractionType(makeUpdate())).toBeNull();
    });
  });

  describe('in a group', () => {
    it.each(['/status', '/status@genfeed_bot', '/link@GENFEED_BOT'])(
      'answers its own command %s',
      (text) => {
        expect(adapter.getInteractionType(makeGroupUpdate(text))).toBe(
          BotInteractionType.APPLICATION_COMMAND,
        );
      },
    );

    it.each(['/ban', '/start', '/start hello', '/status@other_bot', 'hello'])(
      'stays silent on %s',
      (text) => {
        expect(adapter.getInteractionType(makeGroupUpdate(text))).toBeNull();
      },
    );
  });

  describe('parseGroupStart', () => {
    it.each(['group', 'supergroup'])('reads the code sent in a %s', (type) => {
      for (const text of ['/start Abc_123', '/start@Genfeed_Bot Abc_123']) {
        expect(adapter.parseGroupStart(makeGroupUpdate(text, type))).toEqual({
          chatId: '-100123',
          code: 'Abc_123',
          senderId: '99',
          title: 'Acme Team',
          username: undefined,
        });
      }
    });

    it.each([
      ['another bot', makeGroupUpdate('/start@other_bot Abc_123')],
      ['no code', makeGroupUpdate('/start')],
      ['another command', makeGroupUpdate('/link Abc_123')],
      ['plain text', makeGroupUpdate('start Abc_123')],
      ['a private chat', makeUpdate('/start Abc_123')],
      [
        'an edited message',
        {
          edited_message: makeGroupUpdate('/start Abc_123').message,
          update_id: 1,
        },
      ],
    ])('ignores %s', (_case, update) => {
      expect(adapter.parseGroupStart(update)).toBeNull();
    });
  });

  describe('parseMessage', () => {
    it('parses /status command', () => {
      const msg = adapter.parseMessage(makeUpdate('/status'));
      expect(msg?.command).toBe(BotCommandType.STATUS);
      expect(msg?.chatId).toBe('12345');
      expect(msg?.platformUserId).toBe('99');
      expect(msg?.platform).toBe(CredentialPlatform.TELEGRAM);
    });

    it('parses /set_brand command with brand name', () => {
      const msg = adapter.parseMessage(makeUpdate('/set_brand MyBrand'));
      expect(msg?.command).toBe(BotCommandType.SET_BRAND);
      expect(msg?.brandName).toBe('MyBrand');
    });

    it('parses /prompt_video with prompt text', () => {
      const msg = adapter.parseMessage(
        makeUpdate('/prompt_video a sunset over mountains'),
      );
      expect(msg?.command).toBe(BotCommandType.PROMPT_VIDEO);
      expect(msg?.prompt).toBe('a sunset over mountains');
    });

    it('reads the code a t.me link sends with /start', () => {
      const msg = adapter.parseMessage(makeUpdate('/start abc123'));
      expect(msg).toMatchObject({
        command: BotCommandType.LINK,
        isSharedChat: false,
        linkCode: 'abc123',
      });
    });

    it('treats a bare /start and /link as a request to connect', () => {
      for (const text of ['/start', '/link']) {
        const msg = adapter.parseMessage(makeUpdate(text));
        expect(msg?.command).toBe(BotCommandType.LINK);
        expect(msg?.linkCode).toBeUndefined();
      }
    });

    it('names the sender by username, else by their shown name', () => {
      const from = { first_name: 'Ada', id: '99', last_name: 'Lovelace' };
      const update = (sender: object) => ({
        message: {
          chat: { id: '1', type: 'private' },
          from: sender,
          text: '/link',
        },
      });
      expect(
        adapter.parseMessage(update({ ...from, username: 'ada' }))
          ?.platformUserLabel,
      ).toBe('@ada');
      expect(adapter.parseMessage(update(from))?.platformUserLabel).toBe(
        'Ada Lovelace',
      );
    });

    it('marks every chat that is not private as shared', () => {
      for (const type of ['group', 'supergroup', 'channel', undefined]) {
        const msg = adapter.parseMessage({
          message: {
            chat: { id: '1', type },
            from: { id: '2' },
            text: '/link@genfeed_bot',
          },
        });
        expect(msg?.isSharedChat).toBe(true);
      }
    });

    it('returns null for unknown command', () => {
      const msg = adapter.parseMessage(makeUpdate('/unknown_cmd'));
      expect(msg).toBeNull();
    });

    it('returns null when chat.id is missing', () => {
      const body = {
        message: { from: { id: '1' }, text: '/status' },
        update_id: 1,
      };
      expect(adapter.parseMessage(body)).toBeNull();
    });

    it('handles edited_message fallback', () => {
      const body = {
        edited_message: {
          chat: { id: '888' },
          from: { id: '777' },
          text: '/status',
        },
        update_id: 2,
      };
      const msg = adapter.parseMessage(body);
      expect(msg?.chatId).toBe('888');
    });
  });

  describe('buildImmediateResponse', () => {
    it('returns ok:true with default message', () => {
      const res = adapter.buildImmediateResponse(
        BotResponseType.DEFERRED_CHANNEL_MESSAGE,
      );
      expect(res).toEqual({ message: 'ok', ok: true });
    });

    it('returns provided message text', () => {
      const res = adapter.buildImmediateResponse(
        BotResponseType.DEFERRED_CHANNEL_MESSAGE,
        'processing',
      );
      expect(res).toEqual({ message: 'processing', ok: true });
    });
  });

  describe('sendFollowupMessage', () => {
    it('calls Telegram sendMessage endpoint', async () => {
      await adapter.sendFollowupMessage('', '12345', 'Hello!');
      expect(httpService.post).toHaveBeenCalledWith(
        expect.stringContaining('/sendMessage'),
        expect.objectContaining({ chat_id: '12345', text: 'Hello!' }),
        expect.any(Object),
      );
    });

    it('sends names with underscores as plain text', async () => {
      await adapter.sendFollowupMessage('', '12345', 'Brand: my_brand');
      // Telegram refuses a Markdown message whose entity never closes.
      expect(httpService.post.mock.calls[0]?.[1]).toEqual({
        chat_id: '12345',
        text: 'Brand: my_brand',
      });
    });

    it('shows a link as a button', async () => {
      await adapter.sendFollowupMessage('', '12345', 'Connect', {
        label: 'Open',
        url: 'https://app.example.com/oauth/chat?code=abc',
      });
      expect(httpService.post.mock.calls[0]?.[1]).toMatchObject({
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: 'Open',
                url: 'https://app.example.com/oauth/chat?code=abc',
              },
            ],
          ],
        },
      });
    });

    it('throws when bot token is not configured', async () => {
      configService.get.mockReturnValue(undefined);
      const module2: TestingModule = await Test.createTestingModule({
        providers: [
          TelegramBotAdapter,
          { provide: ConfigService, useValue: configService },
          { provide: HttpService, useValue: httpService },
          { provide: LoggerService, useValue: loggerService },
        ],
      }).compile();
      const noTokenAdapter =
        module2.get<TelegramBotAdapter>(TelegramBotAdapter);
      await expect(
        noTokenAdapter.sendFollowupMessage('', '123', 'msg'),
      ).rejects.toThrow('TELEGRAM_BOT_TOKEN is not configured');
    });
  });

  describe('extractChatId', () => {
    it('extracts chat id from message', () => {
      expect(adapter.extractChatId(makeUpdate('/status', '42'))).toBe('42');
    });

    it('returns null when no message', () => {
      expect(adapter.extractChatId({ update_id: 1 })).toBeNull();
    });
  });
});
