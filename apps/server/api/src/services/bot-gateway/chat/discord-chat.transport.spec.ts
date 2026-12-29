import { DiscordChatTransport } from '@api/services/bot-gateway/chat/discord-chat.transport';
import type { CacheService } from '@api/services/cache/cache.service';
import { DiscordBotApiService } from '@api/services/integrations/discord/services/discord-bot-api.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { downloadDiscordAttachment } from '@libs/security/discord-media-attachment';
import type { HttpService } from '@nestjs/axios';
import { AxiosError, AxiosHeaders } from 'axios';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The client reads real Axios errors; the fake HTTP client sends nothing.
vi.unmock('axios');
vi.mock('@libs/security/discord-media-attachment', () => ({
  downloadDiscordAttachment: vi.fn(),
}));

const API = 'https://discord.com/api/v10';
const ADA = { global_name: 'Ada', id: '555', username: 'ada.l' };
const SETTINGS: Record<string, string> = {
  DISCORD_BOT_TOKEN: 'bot-token',
  DISCORD_CLIENT_ID: '1100',
};

function refused(status: number): AxiosError {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError('refused', undefined, config, undefined, {
    config,
    data: {},
    headers: {},
    status,
    statusText: '',
  });
}

function interaction(fields: Record<string, unknown>) {
  return {
    application_id: '1100',
    id: 'interaction-1',
    token: 'token-1',
    ...fields,
  };
}

/** The real transport and API client, over a Discord that only records. */
function setup() {
  const requests: Array<{ body: unknown; method: string; url: string }> = [];
  const refusals: AxiosError[] = [];
  const answer = (method: string) => (url: string, body: unknown) => {
    requests.push({ body, method, url });
    const refusal = refusals.shift();
    if (refusal) return throwError(() => refusal);
    return of({
      data: url.endsWith('/users/@me/channels') ? { id: 'dm-9' } : {},
    });
  };
  const http = { patch: answer('patch'), post: answer('post') };
  const cache = new Map<string, unknown>();
  const cacheService = {
    get: async (key: string) => cache.get(key) ?? null,
    set: async (key: string, value: unknown) => {
      cache.set(key, value);
    },
  };
  const transport = new DiscordChatTransport(
    new DiscordBotApiService(
      asConfigService({ get: (key: string) => SETTINGS[key] }),
      http as unknown as HttpService,
    ),
    cacheService as unknown as CacheService,
    createMockLogger(),
  );
  return { refusals, requests, transport };
}

describe('DiscordChatTransport', () => {
  beforeEach(() => {
    vi.mocked(downloadDiscordAttachment).mockReset();
  });

  describe('reading', () => {
    it('reads /genfeed from a server member, and nothing else', () => {
      const { transport } = setup();

      expect(
        transport.readMessage(
          interaction({
            data: {
              name: 'genfeed',
              options: [{ name: 'message', value: ' Hello ' }],
            },
            member: { user: ADA },
            type: 2,
          }),
        ),
      ).toEqual({
        messageId: 'interaction-1',
        platform: 'discord',
        remoteLabel: 'Ada',
        remoteUserId: '555',
        text: 'Hello',
      });
      expect(
        transport.readMessage(
          interaction({ data: { name: 'unlink' }, type: 2, user: ADA }),
        ),
      ).toBeNull();
      expect(
        transport.readMessage(
          interaction({ data: { name: 'genfeed' }, type: 2 }),
        ),
      ).toBeNull();
    });

    it('reads a button press from a direct message', () => {
      const { transport } = setup();

      expect(
        transport.readPress(
          interaction({ data: { custom_id: 'abc:1' }, type: 3, user: ADA }),
        ),
      ).toEqual({
        data: 'abc:1',
        platform: 'discord',
        pressId: 'interaction-1',
        remoteUserId: '555',
      });
      expect(
        transport.readPress(interaction({ type: 2, user: ADA })),
      ).toBeNull();
    });
  });

  describe('answering', () => {
    it('answers only the person in a server, with the buttons on the last part', async () => {
      const { requests, transport } = setup();
      await transport.rememberInteraction(
        interaction({ context: 0, member: { user: ADA }, type: 2 }),
      );

      await transport.sendText('555', 'a'.repeat(2500), {
        buttons: Array.from({ length: 7 }, (_, at) => ({
          data: `post-abcdefg:${at}`,
          label: 'b'.repeat(100),
        })),
        link: { label: 'Open', url: 'https://app.genfeed.ai/posts/1' },
      });

      expect(requests.map(({ method, url }) => [method, url])).toEqual([
        ['post', `${API}/webhooks/1100/token-1`],
        ['post', `${API}/webhooks/1100/token-1`],
      ]);
      const [first, last] = requests.map(({ body }) => body) as Array<{
        components?: Array<{
          components: Array<{ label: string; url?: string }>;
        }>;
        content: string;
        flags?: number;
      }>;
      expect(first.flags).toBe(64);
      expect(first.components).toBeUndefined();
      expect(last.flags).toBe(64);
      expect(first.content.length + last.content.length).toBeGreaterThanOrEqual(
        2500,
      );
      expect(last.components?.map((row) => row.components.length)).toEqual([
        5, 3,
      ]);
      expect(last.components?.[0].components[0].label).toHaveLength(80);
      expect(last.components?.[1].components[2]).toMatchObject({
        style: 5,
        url: 'https://app.genfeed.ai/posts/1',
      });
    });

    it('answers openly in the app’s direct messages', async () => {
      const { requests, transport } = setup();
      await transport.rememberInteraction(
        interaction({ context: 1, type: 2, user: ADA }),
      );

      await transport.sendText('555', 'Done.');

      expect(requests[0].body).toEqual({ content: 'Done.' });
    });

    it('writes to the person directly once the interaction is gone', async () => {
      const { requests, transport } = setup();

      await transport.sendText('555', 'Your video is ready.');

      expect(requests).toEqual([
        {
          body: { recipient_id: '555' },
          method: 'post',
          url: `${API}/users/@me/channels`,
        },
        {
          body: { content: 'Your video is ready.' },
          method: 'post',
          url: `${API}/channels/dm-9/messages`,
        },
      ]);
    });

    it('writes to the person directly when Discord refuses the token', async () => {
      const { refusals, requests, transport } = setup();
      await transport.rememberInteraction(
        interaction({ context: 0, member: { user: ADA }, type: 2 }),
      );
      refusals.push(refused(401));

      await transport.sendText('555', 'Your video is ready.');

      expect(requests.map(({ url }) => url)).toEqual([
        `${API}/webhooks/1100/token-1`,
        `${API}/users/@me/channels`,
        `${API}/channels/dm-9/messages`,
      ]);
      // A direct message is private already.
      expect(requests[2].body).toEqual({ content: 'Your video is ready.' });
    });

    it('sends the result as a file with the message', async () => {
      vi.mocked(downloadDiscordAttachment).mockResolvedValue({
        attachment: Buffer.from('png'),
        name: 'generated.png',
      });
      const { requests, transport } = setup();
      await transport.rememberInteraction(
        interaction({ context: 0, member: { user: ADA }, type: 2 }),
      );

      await transport.sendMedia('555', {
        caption: 'Your image',
        kind: 'photo',
        url: 'https://cdn.genfeed.ai/a.png',
      });

      const form = requests[0].body as FormData;
      expect(JSON.parse(String(form.get('payload_json')))).toEqual({
        attachments: [{ filename: 'generated.png', id: 0 }],
        content: 'Your image',
        embeds: [{ image: { url: 'attachment://generated.png' } }],
        flags: 64,
      });
      expect(form.get('files[0]')).toBeInstanceOf(Blob);
    });

    it('sends the link when the result cannot be attached', async () => {
      vi.mocked(downloadDiscordAttachment).mockResolvedValue(null);
      const { requests, transport } = setup();

      await transport.sendMedia('555', {
        caption: 'Your video',
        kind: 'video',
        url: 'https://cdn.genfeed.ai/a.mp4',
      });

      expect(requests[1].body).toEqual({
        content: 'Your video\nhttps://cdn.genfeed.ai/a.mp4',
      });
    });
  });

  describe('a button press', () => {
    const press = {
      data: 'abc:1',
      platform: CredentialPlatform.DISCORD,
      pressId: 'press-1',
      remoteUserId: '555',
    };

    it('takes the buttons off the message that was pressed', async () => {
      const { requests, transport } = setup();
      await transport.rememberInteraction(
        interaction({
          context: 0,
          id: 'press-1',
          member: { user: ADA },
          token: 'token-2',
          type: 3,
        }),
      );

      await transport.removeButtons(press);

      expect(requests).toEqual([
        {
          body: { components: [] },
          method: 'patch',
          url: `${API}/webhooks/1100/token-2/messages/@original`,
        },
      ]);
    });

    it('says something only when nothing else will answer', async () => {
      const { requests, transport } = setup();
      await transport.rememberInteraction(
        interaction({
          context: 0,
          id: 'press-1',
          member: { user: ADA },
          token: 'token-2',
          type: 3,
        }),
      );

      await transport.acknowledgePress(press, {
        isOnlyReply: false,
        text: 'Publishing…',
      });
      await transport.acknowledgePress(press, {
        isOnlyReply: true,
        text: 'Already done.',
      });

      expect(requests).toEqual([
        {
          body: { content: 'Already done.', flags: 64 },
          method: 'post',
          url: `${API}/webhooks/1100/token-2`,
        },
      ]);
    });

    it('does nothing for a press it no longer knows', async () => {
      const { requests, transport } = setup();

      await transport.removeButtons(press);
      await transport.acknowledgePress(press, {
        isOnlyReply: true,
        text: 'Done.',
      });

      expect(requests).toEqual([]);
    });
  });
});
