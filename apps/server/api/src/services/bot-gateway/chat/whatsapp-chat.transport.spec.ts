import { WhatsappChatTransport } from '@api/services/bot-gateway/chat/whatsapp-chat.transport';
import type { CacheService } from '@api/services/cache/cache.service';
import { WhatsappService } from '@api/services/integrations/whatsapp/services/whatsapp.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { safeFetch } from '@libs/security/destination-guard';
import type { HttpService } from '@nestjs/axios';
import { AxiosError, AxiosHeaders } from 'axios';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The transport reads real Axios errors; the fake HTTP client sends nothing.
vi.unmock('axios');
vi.mock('@libs/security/destination-guard', () => ({ safeFetch: vi.fn() }));

const ADA = '+15551234567';
const SETTINGS: Record<string, string> = {
  WHATSAPP_TWILIO_ACCOUNT_SID: 'AC1',
  WHATSAPP_TWILIO_AUTH_TOKEN: 'token',
  WHATSAPP_TWILIO_PHONE_NUMBER: '+14155238886',
};

function refused(status: number, code = 0): AxiosError {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError('refused', undefined, config, undefined, {
    config,
    data: { code },
    headers: {},
    status,
    statusText: '',
  });
}

/** The real transport and API client, over a Twilio that only records. */
function setup(settings = SETTINGS) {
  const sent: Array<Record<string, string>> = [];
  const typing: unknown[] = [];
  const refusals: AxiosError[] = [];
  /** Stored messages Twilio no longer has. */
  const unknownTemplates = new Set<string>();
  const cached = new Map<string, unknown>();
  let templates = 0;
  const http = {
    post: (url: string, body: unknown) => {
      if (url.endsWith('/v1/Content')) {
        templates += 1;
        return of({ data: { sid: `HX${templates}` } });
      }
      if (url.endsWith('/Typing.json')) {
        typing.push(body);
        return of({ data: {} });
      }
      const message = Object.fromEntries(new URLSearchParams(String(body)));
      sent.push(message);
      const refusal = unknownTemplates.has(message.ContentSid ?? '')
        ? refused(400, 21655)
        : refusals.shift();
      return refusal ? throwError(() => refusal) : of({ data: { sid: 'SM1' } });
    },
  };
  const cache = {
    del: async (key: string) => cached.delete(key),
    get: async (key: string) => cached.get(key) ?? null,
    set: async (key: string, value: unknown) => {
      cached.set(key, value);
      return true;
    },
  };
  const config = asConfigService({ get: (key: string) => settings[key] });
  return {
    refusals,
    sent,
    templateCount: () => templates,
    transport: new WhatsappChatTransport(
      config,
      new WhatsappService(
        config,
        createMockLogger(),
        http as unknown as HttpService,
      ),
      cache as unknown as CacheService,
    ),
    typing,
    unknownTemplates,
  };
}

function inbound(fields: Record<string, string>): Record<string, string> {
  return {
    Body: '',
    From: `whatsapp:${ADA}`,
    MessageSid: 'SM7',
    NumMedia: '0',
    ProfileName: 'Ada',
    ...fields,
  };
}

function buttonsNamed(...labels: string[]) {
  return labels.map((label, index) => ({ data: `token:${index}`, label }));
}

function file(headers: Record<string, string>, status = 200): void {
  vi.mocked(safeFetch).mockResolvedValue(
    new Response('file', { headers, status }),
  );
}

describe('WhatsappChatTransport', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(safeFetch).mockReset();
  });

  describe('reading', () => {
    it('reads a message by the number that sent it', () => {
      expect(
        setup().transport.readMessage(inbound({ Body: ' Make a post ' })),
      ).toEqual({
        messageId: 'SM7',
        platform: CredentialPlatform.WHATSAPP,
        remoteLabel: `Ada (${ADA})`,
        remoteUserId: ADA,
        text: 'Make a post',
      });
    });

    it('reads a voice note as a message without text', () => {
      expect(
        setup().transport.readMessage(inbound({ NumMedia: '1' }))?.text,
      ).toBe('');
    });

    it.each([
      ['a command', { Body: '/status' }],
      ['an empty message', {}],
      ['a button press', { Body: 'Approve', ButtonPayload: 'token:0' }],
      ['another channel', { Body: 'Hello', From: ADA }],
    ])('does not read %s as a message', (_name, fields) => {
      expect(setup().transport.readMessage(inbound(fields))).toBeNull();
    });

    it('reads a press by who pressed it', () => {
      const { transport } = setup();

      expect(
        transport.readPress(
          inbound({ Body: 'Approve', ButtonPayload: 'token:0' }),
        ),
      ).toEqual({
        data: 'token:0',
        platform: CredentialPlatform.WHATSAPP,
        pressId: 'SM7',
        remoteUserId: ADA,
      });
      expect(transport.readPress(inbound({ Body: 'Approve' }))).toBeNull();
      expect(transport.readPress(undefined)).toBeNull();
    });
  });

  describe('sending', () => {
    it('splits a long answer, ends it with the link, then sends the buttons', async () => {
      const { sent, transport } = setup();

      await transport.sendText(ADA, 'word '.repeat(500), {
        buttons: buttonsNamed('Approve', 'Cancel'),
        link: { label: 'Open in Genfeed', url: 'https://app.example.com/t' },
      });

      expect(sent).toHaveLength(3);
      for (const { Body, From, To } of sent.slice(0, 2)) {
        expect(Body.length).toBeLessThanOrEqual(1600);
        expect([From, To]).toEqual([
          'whatsapp:+14155238886',
          `whatsapp:${ADA}`,
        ]);
      }
      expect(sent[1]?.Body).toMatch(
        /Open in Genfeed: https:\/\/app\.example\.com\/t$/,
      );
      expect(sent[2]).toEqual({
        ContentSid: 'HX1',
        ContentVariables: JSON.stringify({
          1: 'Approve',
          2: 'token:0',
          3: 'Cancel',
          4: 'token:1',
        }),
        From: 'whatsapp:+14155238886',
        To: `whatsapp:${ADA}`,
      });
    });

    it('writes long choices in full and numbers every button', async () => {
      const { sent, transport } = setup();

      await transport.sendText(ADA, 'Which one?', {
        buttons: buttonsNamed('Short', 'The one with the red\nbackground'),
      });

      expect(sent[0]?.Body).toBe(
        'Which one?\n\n1. Short\n2. The one with the red background',
      );
      const variables = JSON.parse(sent[1]?.ContentVariables ?? '{}');
      expect(variables[1]).toBe('1. Short');
      expect(variables[3]).toMatch(/^2\. The one/);
      expect(variables[3].length).toBeLessThanOrEqual(20);
    });

    it('sends three buttons a message and stores each size once', async () => {
      const { sent, templateCount, transport } = setup();
      const buttons = buttonsNamed('A', 'B', 'C', 'D', 'E', 'F', 'G');

      await transport.sendText(ADA, 'Which one?', { buttons });
      await transport.sendText(ADA, 'And now?', { buttons });

      expect(sent.map(({ ContentSid }) => ContentSid)).toEqual([
        undefined,
        'HX1',
        'HX1',
        'HX2',
        undefined,
        'HX1',
        'HX1',
        'HX2',
      ]);
      expect(templateCount()).toBe(2);
    });

    it('stores the buttons again when Twilio no longer has them', async () => {
      const { sent, templateCount, transport, unknownTemplates } = setup();
      const options = { buttons: buttonsNamed('Approve') };
      await transport.sendText(ADA, 'First', options);
      unknownTemplates.add('HX1');

      await transport.sendText(ADA, 'Second', options);
      await transport.sendText(ADA, 'Third', options);

      expect(sent.flatMap(({ ContentSid }) => ContentSid ?? [])).toEqual([
        'HX1',
        'HX1',
        'HX2',
        'HX2',
      ]);
      expect(templateCount()).toBe(2);
    });

    it('sends once more after a passing failure, and only once', async () => {
      const { refusals, sent, transport } = setup();
      refusals.push(refused(429), refused(429));

      const sending = expect(transport.sendText(ADA, 'Hello')).rejects.toThrow(
        'refused',
      );
      await vi.advanceTimersByTimeAsync(999);
      expect(sent).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      await sending;

      expect(sent).toHaveLength(2);
    });

    it('does not repeat a message Twilio refused for good', async () => {
      const { refusals, sent, transport } = setup();
      refusals.push(refused(400, 63016));

      await expect(transport.sendText(ADA, 'Hello')).rejects.toThrow('refused');
      expect(sent).toHaveLength(1);
    });

    it('sends nothing while WhatsApp is not set up', async () => {
      const { sent, transport } = setup({});

      await expect(transport.sendText(ADA, 'Hello')).rejects.toMatchObject({
        status: 503,
      });
      expect(sent).toEqual([]);
    });

    it('sends a file WhatsApp takes', async () => {
      const { sent, transport } = setup();
      file({ 'content-length': '2000', 'content-type': 'video/mp4' });

      await transport.sendMedia(ADA, {
        caption: 'a'.repeat(2000),
        kind: 'video',
        url: 'https://cdn.example.com/v.mp4',
      });

      expect(sent[0]?.MediaUrl).toBe('https://cdn.example.com/v.mp4');
      expect(sent[0]?.Body.length).toBeLessThanOrEqual(1024);
    });

    it.each([
      [
        'too large',
        { 'content-length': '17000000', 'content-type': 'video/mp4' },
        200,
      ],
      [
        'of another type',
        { 'content-length': '2000', 'content-type': 'video/webm' },
        200,
      ],
      ['of unknown size', { 'content-type': 'video/mp4' }, 200],
      ['gone', { 'content-length': '20', 'content-type': 'video/mp4' }, 404],
    ])('refuses a file that is %s', async (_name, headers, status) => {
      const { sent, transport } = setup();
      file(headers, status);

      await expect(
        transport.sendMedia(ADA, {
          kind: 'video',
          url: 'https://cdn.example.com/v.mp4',
        }),
      ).rejects.toThrow('WhatsApp cannot take this file');
      expect(sent).toEqual([]);
    });

    it('answers a press only when nothing else will', async () => {
      const { sent, transport, typing } = setup();
      const press = {
        data: 'token:0',
        platform: CredentialPlatform.WHATSAPP,
        pressId: 'SM8',
        remoteUserId: ADA,
      };

      await transport.acknowledgePress(press, {
        isOnlyReply: false,
        text: 'Approve',
      });
      await transport.acknowledgePress(press, {
        isOnlyReply: true,
        text: 'This button no longer works.',
      });
      await transport.showTyping(ADA, press.pressId);

      expect(sent.map(({ Body }) => Body)).toEqual([
        'This button no longer works.',
      ]);
      expect(typing).toEqual([{ channel: 'whatsapp', messageId: 'SM8' }]);
    });
  });
});
