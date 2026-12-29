import 'reflect-metadata';

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: {
    decrypt: (value: string) => value.replace(/^encrypted:/, ''),
  },
}));

import { createHmac } from 'node:crypto';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { DiscordBotAdapter } from '@api/services/bot-gateway/adapters/discord-bot.adapter';
import { SlackBotAdapter } from '@api/services/bot-gateway/adapters/slack-bot.adapter';
import { TelegramBotAdapter } from '@api/services/bot-gateway/adapters/telegram-bot.adapter';
import { WhatsappBotAdapter } from '@api/services/bot-gateway/adapters/whatsapp-bot.adapter';
import { BotGatewayController } from '@api/services/bot-gateway/bot-gateway.controller';
import { BotGatewayService } from '@api/services/bot-gateway/bot-gateway.service';
import { createSignedBotWebhookBodyParser } from '@api/services/bot-gateway/bot-webhook-body.util';
import { BotChatService } from '@api/services/bot-gateway/chat/bot-chat.service';
import type {
  BotChatMessage,
  BotChatPress,
} from '@api/services/bot-gateway/chat/bot-chat.types';
import { SlackChatTransport } from '@api/services/bot-gateway/chat/slack-chat.transport';
import { TelegramChatTransport } from '@api/services/bot-gateway/chat/telegram-chat.transport';
import { WhatsappChatTransport } from '@api/services/bot-gateway/chat/whatsapp-chat.transport';
import { DiscordChatInteractionsService } from '@api/services/bot-gateway/services/discord-chat-interactions.service';
import { SlackChatEventsService } from '@api/services/bot-gateway/services/slack-chat-events.service';
import { TelegramGroupConnectService } from '@api/services/bot-gateway/services/telegram-group-connect.service';
import { CacheService } from '@api/services/cache/cache.service';
import { SlackBotApiService } from '@api/services/integrations/slack/services/slack-bot-api.service';
import type { SlackChatMessage } from '@api/services/integrations/slack/services/slack-bot-api.types';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { asConfigService } from '@libs/config/config.mock';
import { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PATH = '/v1/webhooks/bot/slack';
const SIGNING_SECRET = 'signing-secret';
const PUBLISH = 'post-abcdefg:1';
const RESPONSE_URL = 'https://hooks.slack.com/actions/T1/1/abc';

/** Slack's documented rule: HMAC-SHA256 of `v0:{timestamp}:{raw body}`. */
function signed(body: string, timestamp: string, secret = SIGNING_SECRET) {
  const digest = createHmac('sha256', secret)
    .update(`v0:${timestamp}:${body}`)
    .digest('hex');
  return `v0=${digest}`;
}

function eventCallback(event: Record<string, unknown>) {
  return {
    authorizations: [{ is_bot: true, user_id: 'UBOT' }],
    event: { ts: '1.1', user: 'U555', ...event },
    event_id: 'Ev1',
    team_id: 'T1',
    type: 'event_callback',
  };
}

describe('the Slack events webhook, for the Genfeed agent', () => {
  let app: INestApplication;
  /** What Slack was asked to show, in order. */
  let sent: Array<{ message: SlackChatMessage; to: string; token?: string }>;
  let messages: BotChatMessage[];
  let presses: BotChatPress[];
  let isAgentDown: boolean;
  let legacy: unknown[];
  /** The connections a disconnect removed. */
  let removed: string[];

  const send = (
    body: string,
    type: 'form' | 'json',
    signature?: string,
  ): request.Test => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    return request(app.getHttpServer())
      .post(PATH)
      .set('X-Slack-Signature', signature ?? signed(body, timestamp))
      .set('X-Slack-Request-Timestamp', timestamp)
      .type(type)
      .send(body);
  };
  const post = (payload: unknown, signature?: string) =>
    send(JSON.stringify(payload), 'json', signature);

  beforeEach(async () => {
    sent = [];
    messages = [];
    presses = [];
    legacy = [];
    removed = [];
    isAgentDown = false;
    const settings: Record<string, string> = {
      SLACK_SIGNING_SECRET: SIGNING_SECRET,
    };
    const cache = new Map<string, unknown>();
    let transport: SlackChatTransport | undefined;

    const module = await Test.createTestingModule({
      controllers: [BotGatewayController],
      providers: [
        SlackBotAdapter,
        SlackChatEventsService,
        SlackChatTransport,
        {
          provide: CacheService,
          useValue: {
            get: async (key: string) => cache.get(key) ?? null,
            set: async (key: string, value: unknown) => {
              cache.set(key, value);
            },
          },
        },
        {
          provide: ConfigService,
          useValue: asConfigService({ get: (key: string) => settings[key] }),
        },
        { provide: LoggerService, useValue: createMockLogger() },
        { provide: HttpService, useValue: {} },
        {
          provide: CredentialsService,
          useValue: {
            remove: async (id: string) => {
              removed.push(id);
              return null;
            },
          },
        },
        {
          provide: PrismaService,
          useValue: {
            botAccountLink: {
              findFirst: async () => ({ organizationId: 'org-1' }),
            },
            credential: {
              findFirst: async ({
                where,
              }: {
                where: { externalId: string; organizationId?: string };
              }) =>
                where.externalId === 'T1' && where.organizationId === 'org-1'
                  ? { accessToken: 'encrypted:xoxb-t1' }
                  : null,
              findMany: async ({ where }: { where: { externalId: string } }) =>
                where.externalId === 'T1' ? [{ id: 'brand-slack' }] : [],
            },
          },
        },
        {
          provide: SlackBotApiService,
          useValue: {
            openDirectMessage: async () => 'D123',
            postEphemeral: async (
              token: string,
              channel: string,
              user: string,
              message: SlackChatMessage,
            ) => {
              sent.push({ message, to: `ephemeral:${channel}:${user}`, token });
            },
            postMessage: async (
              token: string,
              channel: string,
              message: SlackChatMessage,
            ) => {
              sent.push({ message, to: channel, token });
            },
            respond: async (url: string, message: SlackChatMessage) => {
              sent.push({ message, to: url });
            },
          },
        },
        {
          // The agent answers through the transport, as the real one does.
          provide: BotChatService,
          useValue: {
            handleMessage: async (message: BotChatMessage) => {
              if (isAgentDown) throw new Error('agent down');
              messages.push(message);
              await transport?.sendText(
                message.remoteUserId,
                'Here is a draft.',
                { buttons: [{ data: PUBLISH, label: 'Publish now' }] },
              );
            },
            handlePress: async (press: BotChatPress) => {
              presses.push(press);
              await transport?.removeButtons(press);
            },
          },
        },
        {
          provide: BotGatewayService,
          useValue: {
            handleInteraction: async (_platform: string, body: unknown) => {
              legacy.push(body);
              return { message: 'Unlinked.', type: 'text' };
            },
          },
        },
        { provide: DiscordBotAdapter, useValue: {} },
        { provide: DiscordChatInteractionsService, useValue: {} },
        { provide: TelegramBotAdapter, useValue: {} },
        { provide: TelegramChatTransport, useValue: {} },
        { provide: TelegramGroupConnectService, useValue: {} },
        { provide: WhatsappBotAdapter, useValue: {} },
        { provide: WhatsappChatTransport, useValue: {} },
      ],
    }).compile();
    transport = module.get(SlackChatTransport);
    app = module.createNestApplication({ bodyParser: false, logger: false });
    app.setGlobalPrefix('v1');
    // The parser the API mounts, so the test signs what production checks.
    app.use(createSignedBotWebhookBodyParser('v1'));
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('answers the check Slack makes when the URL is saved', async () => {
    const response = await post({
      challenge: 'abc123',
      type: 'url_verification',
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ challenge: 'abc123' });
  });

  it('refuses a URL check Slack did not sign', async () => {
    const challenge = { challenge: 'abc123', type: 'url_verification' };

    const forged = await post(challenge, signed('{}', '1', 'not-the-secret'));
    const unsigned = await request(app.getHttpServer())
      .post(PATH)
      .type('json')
      .send(JSON.stringify(challenge));

    expect(forged.status).toBe(401);
    expect(unsigned.status).toBe(400);
    expect(forged.body).not.toHaveProperty('challenge');
  });

  it('refuses a message Slack did not sign', async () => {
    const response = await post(
      eventCallback({ channel_type: 'im', text: 'Hi', type: 'message' }),
      'v0=forged',
    );

    expect(response.status).toBe(401);
    expect(messages).toEqual([]);
  });

  it('acknowledges a direct message at once, then answers in it', async () => {
    const response = await post(
      eventCallback({
        channel: 'D123',
        channel_type: 'im',
        text: '  Write a post  ',
        type: 'message',
      }),
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(messages).toEqual([
      {
        messageId: 'Ev1',
        platform: 'slack',
        remoteUserId: 'T1:U555',
        text: 'Write a post',
      },
    ]);
    expect(sent[0]).toMatchObject({
      message: {
        blocks: [
          { text: { text: 'Here is a draft.' } },
          {
            elements: [{ text: { text: 'Publish now' }, value: PUBLISH }],
            type: 'actions',
          },
        ],
      },
      to: 'D123',
      token: 'xoxb-t1',
    });
  });

  it('answers a channel mention privately, and points only the person to it', async () => {
    await post(
      eventCallback({
        channel: 'C9',
        channel_type: 'channel',
        text: '<@UBOT> write a post',
        type: 'app_mention',
      }),
    );

    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.map(({ to }) => to)).toEqual(['ephemeral:C9:U555', 'D123']);
    expect(messages[0]).toMatchObject({ text: 'write a post' });
  });

  it('hands a button press to the agent, which takes the buttons away', async () => {
    const payload = {
      actions: [{ action_id: 'genfeed-0', value: PUBLISH }],
      message: {
        blocks: [
          {
            text: { text: 'Here is a draft.', type: 'mrkdwn' },
            type: 'section',
          },
          { elements: [], type: 'actions' },
        ],
        text: 'Here is a draft.',
      },
      response_url: RESPONSE_URL,
      team: { id: 'T1' },
      trigger_id: 'trigger-1',
      type: 'block_actions',
      user: { id: 'U555', team_id: 'T1' },
    };

    const response = await send(
      new URLSearchParams({ payload: JSON.stringify(payload) }).toString(),
      'form',
    );

    expect(response.status).toBe(200);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(presses).toEqual([
      {
        data: PUBLISH,
        platform: 'slack',
        pressId: 'trigger-1',
        remoteUserId: 'T1:U555',
      },
    ]);
    expect(sent[0]).toEqual({
      message: {
        blocks: [
          {
            text: { text: 'Here is a draft.', type: 'mrkdwn' },
            type: 'section',
          },
        ],
        replace_original: true,
        text: 'Here is a draft.',
      },
      to: RESPONSE_URL,
    });
  });

  it('says so when the message did not reach the agent', async () => {
    isAgentDown = true;

    await post(
      eventCallback({
        channel: 'D123',
        channel_type: 'im',
        text: 'Hi',
        type: 'message',
      }),
    );

    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      message: { text: expect.stringContaining('Please send it again') },
      to: 'D123',
    });
  });

  it('ignores the app’s own messages', async () => {
    const response = await post(
      eventCallback({
        bot_id: 'B1',
        channel: 'D123',
        channel_type: 'im',
        text: 'Here is a draft.',
        type: 'message',
      }),
    );

    expect(response.status).toBe(200);
    expect(messages).toEqual([]);
    expect(legacy).toEqual([]);
  });

  it('disconnects the workspace once the app is uninstalled from it', async () => {
    const response = await post(eventCallback({ type: 'app_uninstalled' }));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(removed).toEqual(['brand-slack']);
    expect(messages).toEqual([]);
    expect(legacy).toEqual([]);
  });

  it('disconnects the workspace once its bot token is revoked', async () => {
    await post(
      eventCallback({
        tokens: { bot: ['UBOT'], oauth: [] },
        type: 'tokens_revoked',
      }),
    );

    expect(removed).toEqual(['brand-slack']);
  });

  it('keeps the workspace when only a person’s own token is revoked', async () => {
    const response = await post(
      eventCallback({ tokens: { oauth: ['U555'] }, type: 'tokens_revoked' }),
    );

    expect(response.status).toBe(200);
    expect(removed).toEqual([]);
  });

  it('disconnects nothing on an uninstall Slack did not sign', async () => {
    const response = await post(
      eventCallback({ type: 'app_uninstalled' }),
      'v0=forged',
    );

    expect(response.status).toBe(401);
    expect(removed).toEqual([]);
  });

  it('leaves a slash command to the old Slack commands', async () => {
    const response = await send(
      new URLSearchParams({
        command: '/genfeed',
        team_id: 'T1',
        text: 'status',
        user_id: 'U555',
      }).toString(),
      'form',
    );

    expect(response.status).toBe(200);
    expect(legacy).toEqual([
      expect.objectContaining({ command: '/genfeed', text: 'status' }),
    ]);
    expect(messages).toEqual([]);
  });
});
