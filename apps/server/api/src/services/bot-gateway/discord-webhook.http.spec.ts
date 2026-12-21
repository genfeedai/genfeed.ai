import 'reflect-metadata';

import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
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
import { DiscordChatTransport } from '@api/services/bot-gateway/chat/discord-chat.transport';
import { TelegramChatTransport } from '@api/services/bot-gateway/chat/telegram-chat.transport';
import { WhatsappChatTransport } from '@api/services/bot-gateway/chat/whatsapp-chat.transport';
import { DiscordChatInteractionsService } from '@api/services/bot-gateway/services/discord-chat-interactions.service';
import { SlackChatEventsService } from '@api/services/bot-gateway/services/slack-chat-events.service';
import { TelegramGroupConnectService } from '@api/services/bot-gateway/services/telegram-group-connect.service';
import { CacheService } from '@api/services/cache/cache.service';
import { DiscordBotApiService } from '@api/services/integrations/discord/services/discord-bot-api.service';
import type { DiscordMessage } from '@api/services/integrations/discord/services/discord-bot-api.types';
import { asConfigService } from '@libs/config/config.mock';
import { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PATH = '/v1/webhooks/bot/discord';
const APP_ID = '1100';
const ADA = { global_name: 'Ada', id: '555', username: 'ada.l' };
const PUBLISH = 'post-abcdefg:1';

/** Discord's documented rule: Ed25519 over the timestamp and the raw body. */
function signed(privateKey: KeyObject, body: string, timestamp: string) {
  return sign(null, Buffer.from(timestamp + body), privateKey).toString('hex');
}

function command(text: string, place: Record<string, unknown>) {
  return {
    application_id: APP_ID,
    data: { name: 'genfeed', options: [{ name: 'message', value: text }] },
    id: 'interaction-1',
    token: 'token-1',
    type: 2,
    ...place,
  };
}

const IN_A_SERVER = { context: 0, guild_id: '77', member: { user: ADA } };
const IN_THE_APP_DMS = { context: 1, user: ADA };

describe('the Discord interactions webhook, for the Genfeed agent', () => {
  let app: INestApplication;
  let privateKey: KeyObject;
  /** What Discord was asked to show, in order. */
  let sent: Array<{ flags?: number; message: DiscordMessage; to: string }>;
  let messages: BotChatMessage[];
  let presses: BotChatPress[];
  let isAgentDown: boolean;
  let legacy: unknown[];

  const post = (payload: unknown, signature?: string): request.Test => {
    const body = JSON.stringify(payload);
    const timestamp = '1766300000';
    return request(app.getHttpServer())
      .post(PATH)
      .set(
        'X-Signature-Ed25519',
        signature ?? signed(privateKey, body, timestamp),
      )
      .set('X-Signature-Timestamp', timestamp)
      .type('json')
      .send(body);
  };

  beforeEach(async () => {
    sent = [];
    messages = [];
    presses = [];
    legacy = [];
    isAgentDown = false;
    const keys = generateKeyPairSync('ed25519');
    privateKey = keys.privateKey;
    const publicKey = keys.publicKey
      .export({ format: 'der', type: 'spki' })
      .subarray(-32)
      .toString('hex');
    const settings: Record<string, string> = { DISCORD_PUBLIC_KEY: publicKey };
    const cache = new Map<string, unknown>();
    let transport: DiscordChatTransport | undefined;

    const module = await Test.createTestingModule({
      controllers: [BotGatewayController],
      providers: [
        DiscordBotAdapter,
        DiscordChatInteractionsService,
        DiscordChatTransport,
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
          provide: DiscordBotApiService,
          useValue: {
            editOriginal: async (
              _app: string,
              token: string,
              message: DiscordMessage,
            ) => {
              sent.push({ message, to: `edit:${token}` });
            },
            sendDirectMessage: async (
              userId: string,
              message: DiscordMessage,
            ) => {
              sent.push({ message, to: `dm:${userId}` });
            },
            sendFollowup: async (
              _app: string,
              token: string,
              message: DiscordMessage,
            ) => {
              sent.push({ flags: message.flags, message, to: token });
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
                {
                  buttons: [{ data: PUBLISH, label: 'Publish now' }],
                },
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
            handlePing: () => ({ type: 1 }),
          },
        },
        { provide: SlackBotAdapter, useValue: {} },
        {
          provide: SlackChatEventsService,
          useValue: { answer: async () => null },
        },
        { provide: TelegramBotAdapter, useValue: {} },
        { provide: TelegramChatTransport, useValue: {} },
        { provide: TelegramGroupConnectService, useValue: {} },
        { provide: WhatsappBotAdapter, useValue: {} },
        { provide: WhatsappChatTransport, useValue: {} },
      ],
    }).compile();
    transport = module.get(DiscordChatTransport);
    app = module.createNestApplication({ bodyParser: false, logger: false });
    app.setGlobalPrefix('v1');
    // The parser the API mounts, so the test signs what production checks.
    app.use(createSignedBotWebhookBodyParser('v1'));
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('answers the check Discord makes when the URL is saved', async () => {
    const response = await post({ type: 1 });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ type: 1 });
  });

  it('refuses a request Discord did not sign', async () => {
    const response = await post(
      command('Write a post', IN_A_SERVER),
      'ab'.repeat(64),
    );

    expect(response.status).toBe(401);
    expect(messages).toEqual([]);
  });

  it('acknowledges at once, then answers only the person in a server', async () => {
    const response = await post(command('  Write a post  ', IN_A_SERVER));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: { flags: 64 }, type: 5 });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(messages).toEqual([
      expect.objectContaining({
        messageId: 'interaction-1',
        platform: 'discord',
        remoteLabel: 'Ada',
        remoteUserId: '555',
        text: 'Write a post',
      }),
    ]);
    expect(sent[0]).toMatchObject({
      flags: 64,
      message: {
        components: [
          {
            components: [{ custom_id: PUBLISH, label: 'Publish now', type: 2 }],
            type: 1,
          },
        ],
        content: 'Here is a draft.',
      },
      to: 'token-1',
    });
  });

  it('answers openly in the app’s direct messages', async () => {
    const response = await post(command('Write a post', IN_THE_APP_DMS));

    expect(response.body).toEqual({ type: 5 });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].flags).toBeUndefined();
  });

  it('hands a button press to the agent, which takes the buttons away', async () => {
    const response = await post({
      application_id: APP_ID,
      data: { custom_id: PUBLISH },
      id: 'press-1',
      token: 'token-2',
      type: 3,
      ...IN_A_SERVER,
    });

    expect(response.body).toEqual({ type: 6 });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(presses).toEqual([
      {
        data: PUBLISH,
        platform: 'discord',
        pressId: 'press-1',
        remoteUserId: '555',
      },
    ]);
    expect(sent[0]).toEqual({
      message: { components: [] },
      to: 'edit:token-2',
    });
  });

  it('says so when the message did not reach the agent', async () => {
    isAgentDown = true;

    await post(command('Write a post', IN_A_SERVER));

    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      flags: 64,
      message: { content: expect.stringContaining('Please send it again') },
    });
  });

  it('leaves the other commands to the old Discord commands', async () => {
    const response = await post({
      application_id: APP_ID,
      data: { name: 'unlink' },
      id: 'interaction-2',
      token: 'token-3',
      type: 2,
      ...IN_A_SERVER,
    });

    expect(response.status).toBe(200);
    expect(legacy).toHaveLength(1);
    expect(messages).toEqual([]);
  });
});
