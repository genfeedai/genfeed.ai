import { TelegramChatTransport } from '@api/services/bot-gateway/chat/telegram-chat.transport';
import { TelegramBotApiService } from '@api/services/integrations/telegram/services/telegram-bot-api.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import type { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Reply = { data: unknown; status: number };

const SENT: Reply = {
  data: { ok: true, result: { message_id: 1 } },
  status: 200,
};

function refused(code: number, parameters?: Record<string, unknown>): Reply {
  return {
    data: { description: 'refused', error_code: code, ok: false, parameters },
    status: code,
  };
}

/** The real transport and API client, over a Telegram that only records. */
function setup(replies: Reply[] = [], token: string | undefined = '1:token') {
  const requests: Array<{ body: Record<string, unknown>; method: string }> = [];
  const http = {
    post: (url: string, body: Record<string, unknown>) => {
      requests.push({ body, method: url.split('/').at(-1) ?? '' });
      return of(replies.shift() ?? SENT);
    },
  };
  return {
    requests,
    transport: new TelegramChatTransport(
      asConfigService({ get: () => token }),
      new TelegramBotApiService(http as unknown as HttpService),
    ),
  };
}

const from = { first_name: 'Ada', id: 42, username: 'ada' };
const chat = { id: 42, type: 'private' };

describe('TelegramChatTransport', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('reading', () => {
    it('reads a private message', () => {
      expect(
        setup().transport.readMessage({
          message: { chat, from, message_id: 7, text: ' Make a post ' },
        }),
      ).toEqual({
        messageId: '7',
        platform: CredentialPlatform.TELEGRAM,
        remoteLabel: expect.stringContaining('ada'),
        remoteUserId: '42',
        text: 'Make a post',
      });
    });

    it('reads a voice note as a message without text', () => {
      expect(
        setup().transport.readMessage({
          message: { chat, from, message_id: 7, voice: { file_id: 'f' } },
        })?.text,
      ).toBe('');
    });

    it.each([
      ['a group', { chat: { id: -1, type: 'supergroup' }, text: 'Hello' }],
      ['a command', { chat, text: '/status' }],
      ['a service notice', { chat }],
    ])('leaves %s alone', (_name, message) => {
      expect(
        setup().transport.readMessage({
          message: { from, message_id: 7, ...message },
        }),
      ).toBeNull();
    });

    it('leaves an edited message and an unknown update alone', () => {
      const { transport } = setup();

      expect(
        transport.readMessage({
          edited_message: { chat, from, message_id: 7, text: 'Hello' },
        }),
      ).toBeNull();
      expect(transport.readMessage(undefined)).toBeNull();
      expect(transport.readPress({})).toBeNull();
    });

    it('reads a press by who pressed it', () => {
      expect(
        setup().transport.readPress({
          callback_query: {
            data: 'token:0',
            from,
            id: 'press-1',
            message: { chat, message_id: 9 },
          },
        }),
      ).toEqual({
        data: 'token:0',
        messageId: '9',
        platform: CredentialPlatform.TELEGRAM,
        pressId: 'press-1',
        remoteUserId: '42',
      });
    });
  });

  describe('sending', () => {
    it('splits a long answer and puts the buttons under its end', async () => {
      const { requests, transport } = setup();

      await transport.sendText('42', 'word '.repeat(1200), {
        buttons: [{ data: 'token:0', label: 'Approve' }],
        link: { label: 'Open in Genfeed', url: 'https://app.example.com/t' },
      });

      expect(requests).toHaveLength(2);
      expect(requests[0]?.body).not.toHaveProperty('reply_markup');
      expect(requests[1]?.body.reply_markup).toEqual({
        inline_keyboard: [
          [{ callback_data: 'token:0', text: 'Approve' }],
          [{ text: 'Open in Genfeed', url: 'https://app.example.com/t' }],
        ],
      });
      for (const { body } of requests) {
        expect(String(body.text).length).toBeLessThanOrEqual(4096);
      }
    });

    it('waits as long as Telegram asks and sends once more', async () => {
      const { requests, transport } = setup([refused(429, { retry_after: 2 })]);

      const sending = transport.sendText('42', 'Hello');
      await vi.advanceTimersByTimeAsync(1999);
      expect(requests).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      await sending;

      expect(requests).toHaveLength(2);
    });

    it('does not repeat what Telegram refuses for good', async () => {
      const { requests, transport } = setup([refused(403)]);

      await expect(transport.sendText('42', 'Hello')).rejects.toThrow();
      expect(requests).toHaveLength(1);
    });

    it('sends a finished video by its address, with a caption that fits', async () => {
      const { requests, transport } = setup();

      await transport.sendMedia('42', {
        caption: 'a'.repeat(2000),
        kind: 'video',
        url: 'https://cdn.example.com/v.mp4',
      });

      expect(requests[0]).toMatchObject({
        body: { chat_id: '42', video: 'https://cdn.example.com/v.mp4' },
        method: 'sendVideo',
      });
      expect(String(requests[0]?.body.caption).length).toBeLessThanOrEqual(
        1024,
      );
    });

    it('closes a press: short notice, then no buttons', async () => {
      const { requests, transport } = setup();
      const press = {
        data: 'token:0',
        messageId: '9',
        platform: CredentialPlatform.TELEGRAM,
        pressId: 'press-1',
        remoteUserId: '42',
      };

      await transport.acknowledgePress(press, {
        isOnlyReply: false,
        text: 'a'.repeat(300),
      });
      await transport.removeButtons(press);
      await transport.removeButtons({ ...press, messageId: undefined });

      expect(requests.map(({ method }) => method)).toEqual([
        'answerCallbackQuery',
        'editMessageReplyMarkup',
      ]);
      expect(String(requests[0]?.body.text).length).toBeLessThanOrEqual(200);
      expect(requests[1]?.body).toEqual({
        chat_id: '42',
        message_id: 9,
        reply_markup: { inline_keyboard: [] },
      });
    });
  });
});
