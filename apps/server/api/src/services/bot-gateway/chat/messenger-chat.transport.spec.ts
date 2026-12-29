import { MessengerChatTransport } from '@api/services/bot-gateway/chat/messenger-chat.transport';
import { MessengerBotApiService } from '@api/services/integrations/facebook/services/messenger-bot-api.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { META_GRAPH_API_VERSION } from '@genfeedai/integrations';
import { asConfigService } from '@libs/config/config.mock';
import type { HttpService } from '@nestjs/axios';
import { AxiosError, AxiosHeaders } from 'axios';
import { of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The client reads real Axios errors; the fake HTTP client sends nothing.
vi.unmock('axios');

const ADA = '24601000000001234';
const SETTINGS: Record<string, string | undefined> = {
  MESSENGER_PAGE_ACCESS_TOKEN: 'page-token',
  MESSENGER_PAGE_ID: '1010',
};

function refused(
  status: number,
  error: { code?: number; is_transient?: boolean } = {},
): AxiosError {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError('refused', undefined, config, undefined, {
    config,
    data: { error },
    headers: {},
    status,
    statusText: '',
  });
}

/** The real transport and API client, over a Meta that only records. */
function setup(settings = SETTINGS) {
  const requests: Array<{ body: Record<string, unknown>; url: string }> = [];
  const tokens: unknown[] = [];
  const refusals: AxiosError[] = [];
  const http = {
    post: (
      url: string,
      body: Record<string, unknown>,
      options: { params: Record<string, unknown> },
    ) => {
      requests.push({ body, url });
      tokens.push(options.params.access_token);
      const refusal = refusals.shift();
      return refusal ? throwError(() => refusal) : of({ data: {} });
    },
  };
  return {
    messages: () => requests.map(({ body }) => body.message),
    refusals,
    requests,
    tokens,
    transport: new MessengerChatTransport(
      new MessengerBotApiService(
        asConfigService({ get: (key: string) => settings[key] }),
        http as unknown as HttpService,
      ),
    ),
  };
}

function event(content: Record<string, unknown>) {
  return {
    recipient: { id: '1010' },
    sender: { id: ADA },
    timestamp: 1_700_000_000_000,
    ...content,
  };
}

function buttonsNamed(...labels: string[]) {
  return labels.map((label, index) => ({ data: `token:${index}`, label }));
}

describe('MessengerChatTransport', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('reading', () => {
    it('takes a message with the address to answer', () => {
      const { transport } = setup();

      expect(
        transport.readMessage(
          event({ message: { mid: 'm_1', text: ' Make a reel ' } }),
        ),
      ).toEqual({
        messageId: 'm_1',
        platform: CredentialPlatform.FACEBOOK,
        remoteLabel: 'Messenger (…1234)',
        remoteUserId: ADA,
        text: 'Make a reel',
      });
    });

    it('takes a photo without words, so the person gets an answer', () => {
      const { transport } = setup();

      expect(
        transport.readMessage(
          event({ message: { attachments: [{ type: 'image' }], mid: 'm_1' } }),
        ),
      ).toMatchObject({ remoteUserId: ADA, text: '' });
    });

    it('takes a press, the same for every delivery of it', () => {
      const { transport } = setup();
      const press = event({ postback: { payload: 'token:0', title: 'Yes' } });

      expect(transport.readPress(press)).toEqual({
        data: 'token:0',
        platform: CredentialPlatform.FACEBOOK,
        pressId: `${ADA}:1700000000000`,
        remoteUserId: ADA,
      });
      expect(transport.readMessage(press)).toBeNull();
    });

    it.each([
      [
        'an echo of its own message',
        { message: { is_echo: true, mid: 'm_1', text: 'Hi' } },
      ],
      ['a delivery receipt', { delivery: { watermark: 1 } }],
      ['a read receipt', { read: { watermark: 1 } }],
      ['a command', { message: { mid: 'm_1', text: '/status' } }],
      ['the Get Started button', { postback: { payload: '/start' } }],
      ['a connect link', { referral: { ref: 'abc' } }],
    ])('is neither a message nor a press: %s', (_name, content) => {
      const { transport } = setup();

      expect(transport.readMessage(event(content))).toBeNull();
      expect(transport.readPress(event(content))).toBeNull();
    });
  });

  describe('sending', () => {
    it("answers as Genfeed's Page", async () => {
      const { requests, tokens, transport } = setup();

      await transport.sendText(ADA, 'Done.');

      expect(requests).toEqual([
        {
          body: {
            message: { text: 'Done.' },
            messaging_type: 'RESPONSE',
            recipient: { id: ADA },
          },
          url: `https://graph.facebook.com/${META_GRAPH_API_VERSION}/1010/messages`,
        },
      ]);
      expect(tokens).toEqual(['page-token']);
    });

    it('splits a text that Messenger would refuse, and loses nothing', async () => {
      const { messages, transport } = setup();
      const text = 'word '.repeat(900).trim();

      await transport.sendText(ADA, text);

      const parts = messages().map((message) =>
        String((message as { text: string }).text),
      );
      expect(parts.length).toBeGreaterThan(1);
      expect(parts.every((part) => part.length <= 2000)).toBe(true);
      expect(parts.join(' ')).toBe(text);
    });

    it('puts three buttons in a message, after the text', async () => {
      const { messages, transport } = setup();

      await transport.sendText(ADA, 'Which one?', {
        buttons: buttonsNamed('One', 'Two', 'Three', 'Four'),
      });

      const template = (...titles: Array<[string, string]>) => ({
        attachment: {
          payload: {
            buttons: titles.map(([title, payload]) => ({
              payload,
              title,
              type: 'postback',
            })),
            template_type: 'button',
            text: 'Choose an answer:',
          },
          type: 'template',
        },
      });
      expect(messages()).toEqual([
        { text: 'Which one?' },
        template(['One', 'token:0'], ['Two', 'token:1'], ['Three', 'token:2']),
        template(['Four', 'token:3']),
      ]);
    });

    it('writes out a choice that is too long for a button', async () => {
      const { messages, transport } = setup();
      const label = 'Publish it on LinkedIn tomorrow morning';

      await transport.sendText(ADA, 'When?', { buttons: buttonsNamed(label) });

      expect(JSON.stringify(messages()[0])).toContain(label);
      const [, buttons] = messages() as Array<{
        attachment: { payload: { buttons: Array<{ title: string }> } };
      }>;
      expect(
        buttons.attachment.payload.buttons[0]?.title.length,
      ).toBeLessThanOrEqual(20);
    });

    it('writes a link after the text', async () => {
      const { messages, transport } = setup();

      await transport.sendText(ADA, 'Ready.', {
        link: { label: 'Open', url: 'https://app.example.com/t' },
      });

      expect(messages()).toEqual([
        { text: 'Ready.\n\nOpen: https://app.example.com/t' },
      ]);
    });

    it('sends a file, and its caption after it', async () => {
      const { messages, transport } = setup();

      await transport.sendMedia(ADA, {
        caption: 'Your cat',
        kind: 'photo',
        url: 'https://cdn.example.com/cat.png',
      });

      expect(messages()).toEqual([
        {
          attachment: {
            payload: { url: 'https://cdn.example.com/cat.png' },
            type: 'image',
          },
        },
        { text: 'Your cat' },
      ]);
    });

    it('shows that the agent is writing', async () => {
      const { requests, transport } = setup();

      await transport.showTyping(ADA);

      expect(requests[0]?.body).toEqual({
        recipient: { id: ADA },
        sender_action: 'typing_on',
      });
    });

    it.each([
      ['a busy Meta', refused(503)],
      ['a rate limit', refused(400, { code: 613 })],
      ['a passing fault', refused(500, { is_transient: true })],
    ])('tries once more after %s', async (_name, refusal) => {
      vi.useFakeTimers();
      const { messages, refusals, transport } = setup();
      refusals.push(refusal);

      const sending = transport.sendText(ADA, 'Done.');
      await vi.runAllTimersAsync();
      await sending;

      expect(messages()).toEqual([{ text: 'Done.' }, { text: 'Done.' }]);
    });

    it('does not repeat what Meta refuses for good', async () => {
      const { messages, refusals, transport } = setup();
      refusals.push(refused(400, { code: 551 }));

      await expect(transport.sendText(ADA, 'Done.')).rejects.toThrow('refused');
      expect(messages()).toHaveLength(1);
    });

    it('says when Messenger is not set up', async () => {
      const { requests, transport } = setup({ MESSENGER_PAGE_ID: '1010' });

      await expect(transport.sendText(ADA, 'Done.')).rejects.toThrow(
        'Messenger is not set up',
      );
      expect(requests).toEqual([]);
    });
  });

  it('answers a press in words only when nothing else will', async () => {
    const { messages, transport } = setup();
    const press = {
      data: 'token:0',
      platform: CredentialPlatform.FACEBOOK,
      pressId: 'p1',
      remoteUserId: ADA,
    };

    await transport.acknowledgePress(press, {
      isOnlyReply: false,
      text: 'Working on it',
    });
    await transport.acknowledgePress(press, {
      isOnlyReply: true,
      text: 'Already used.',
    });

    expect(messages()).toEqual([{ text: 'Already used.' }]);
  });
});
