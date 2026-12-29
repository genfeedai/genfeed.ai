import 'reflect-metadata';

import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { AgentOrchestratorService } from '@api/services/agent-orchestrator/agent-orchestrator.service';
import { AgentTurnAcceptanceService } from '@api/services/agent-orchestrator/agent-turn-acceptance.service';
import { BotAccountLinksService } from '@api/services/bot-account-links/bot-account-links.service';
import type { ResolvedBotAccountLink } from '@api/services/bot-account-links/interfaces/bot-account-link.interface';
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
  BotChatPendingCard,
  BotChatPress,
} from '@api/services/bot-gateway/chat/bot-chat.types';
import { BotChatAnswersService } from '@api/services/bot-gateway/chat/bot-chat-answers.service';
import { BotChatButtonsService } from '@api/services/bot-gateway/chat/bot-chat-buttons.service';
import { BotChatThreadsService } from '@api/services/bot-gateway/chat/bot-chat-threads.service';
import { BotChatTransportsService } from '@api/services/bot-gateway/chat/bot-chat-transports.service';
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
import type { INestApplication, Provider } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PATH = '/v1/webhooks/bot/discord';
const APP_ID = '1100';
const ADA = { global_name: 'Ada', id: '555', username: 'ada.l' };
const PUBLISH = 'post-abcdefg:1';

/** Discord's documented rule: Ed25519 over the timestamp and the raw body. */
function signed(signingKey: KeyObject, body: string, timestamp: string) {
  return sign(null, Buffer.from(timestamp + body), signingKey).toString('hex');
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

function press(data: string, id: string, place: Record<string, unknown>) {
  return {
    application_id: APP_ID,
    data: { custom_id: data },
    id,
    token: `token-${id}`,
    type: 3,
    ...place,
  };
}

const IN_A_SERVER = { context: 0, guild_id: '77', member: { user: ADA } };
const IN_THE_APP_DMS = { context: 1, user: ADA };

/** What Discord was asked to show, in order. */
type DiscordSent = Array<{
  flags?: number;
  message: DiscordMessage;
  to: string;
}>;
type SignedPost = (payload: unknown, signature?: string) => request.Test;

/**
 * Starts the webhook as the API mounts it, with Discord faked and the given
 * chat behind it.
 */
async function startDiscordWebhook(chat: Provider[], legacy: unknown[] = []) {
  const sent: DiscordSent = [];
  const keys = generateKeyPairSync('ed25519');
  const settings: Record<string, string> = {
    DISCORD_PUBLIC_KEY: keys.publicKey
      .export({ format: 'der', type: 'spki' })
      .subarray(-32)
      .toString('hex'),
  };
  const cache = new Map<string, unknown>();

  const module = await Test.createTestingModule({
    controllers: [BotGatewayController],
    providers: [
      DiscordBotAdapter,
      DiscordChatInteractionsService,
      DiscordChatTransport,
      ...chat,
      {
        provide: CacheService,
        useValue: {
          get: async (key: string) => cache.get(key) ?? null,
          getdel: async (key: string) => {
            const value = cache.get(key) ?? null;
            cache.delete(key);
            return value;
          },
          set: async (key: string, value: unknown) => {
            cache.set(key, value);
            return true;
          },
          withLock: (_key: string, run: () => Promise<unknown>) => run(),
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
  const app = module.createNestApplication({
    bodyParser: false,
    logger: false,
  });
  app.setGlobalPrefix('v1');
  // The parser the API mounts, so the test signs what production checks.
  app.use(createSignedBotWebhookBodyParser('v1'));
  await app.init();

  const post: SignedPost = (payload, signature) => {
    const body = JSON.stringify(payload);
    const timestamp = '1766300000';
    return request(app.getHttpServer())
      .post(PATH)
      .set(
        'X-Signature-Ed25519',
        signature ?? signed(keys.privateKey, body, timestamp),
      )
      .set('X-Signature-Timestamp', timestamp)
      .type('json')
      .send(body);
  };
  return { app, module, post, sent };
}

describe('the Discord interactions webhook, for the Genfeed agent', () => {
  let app: INestApplication;
  let post: SignedPost;
  let sent: DiscordSent;
  let messages: BotChatMessage[];
  let presses: BotChatPress[];
  let isAgentDown: boolean;
  let legacy: unknown[];

  beforeEach(async () => {
    messages = [];
    presses = [];
    legacy = [];
    isAgentDown = false;
    ({ app, post, sent } = await startDiscordWebhook(
      [
        {
          // The agent answers through the transport, as the real one does.
          inject: [DiscordChatTransport],
          provide: BotChatService,
          useFactory: (transport: DiscordChatTransport) => ({
            handleMessage: async (message: BotChatMessage) => {
              if (isAgentDown) throw new Error('agent down');
              messages.push(message);
              await transport.sendText(
                message.remoteUserId,
                'Here is a draft.',
                { buttons: [{ data: PUBLISH, label: 'Publish now' }] },
              );
            },
            handlePress: async (pressed: BotChatPress) => {
              presses.push(pressed);
              await transport.removeButtons(pressed);
            },
          }),
        },
      ],
      legacy,
    ));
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
    const response = await post(press(PUBLISH, 'press-1', IN_A_SERVER));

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
      to: 'edit:token-press-1',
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

describe('the Discord interactions webhook, with the chat behind it', () => {
  const BOB = { global_name: 'Bob', id: '666', username: 'bob' };
  const BOB_IN_A_SERVER = { context: 0, guild_id: '77', member: { user: BOB } };
  const ADAS_LINK: ResolvedBotAccountLink = {
    brandId: 'brand-1',
    linkId: 'link-1',
    organizationId: 'org-1',
    userId: 'user-1',
  };
  const ADAS_CARD: BotChatPendingCard = {
    actions: [
      {
        action: 'confirm_mutation',
        kind: 'ui_action',
        label: 'Publish now',
        payload: { approvalId: 'approval-1' },
      },
    ],
    contextVersion: 1,
    linkId: 'link-1',
    organizationId: 'org-1',
    threadId: 'thread-1',
    userId: 'user-1',
  };
  let app: INestApplication;
  let module: TestingModule;
  let post: SignedPost;
  let sent: DiscordSent;
  /** Discord accounts linked to Genfeed, by Discord user id. */
  let links: Map<string, ResolvedBotAccountLink>;
  let turns: unknown[];
  let approvals: unknown[];

  beforeEach(async () => {
    links = new Map([[ADA.id, ADAS_LINK]]);
    turns = [];
    approvals = [];
    ({ app, module, post, sent } = await startDiscordWebhook([
      BotChatService,
      BotChatButtonsService,
      {
        provide: BotAccountLinksService,
        useValue: {
          resolve: async (_platform: string, remoteUserId: string) =>
            links.get(remoteUserId) ?? null,
          startFromChat: async () => ({ url: 'https://app.example/connect/1' }),
        },
      },
      {
        provide: AgentTurnAcceptanceService,
        useValue: {
          accept: async (turn: unknown) => {
            turns.push(turn);
            return { threadId: 'thread-1' };
          },
        },
      },
      {
        provide: AgentOrchestratorService,
        useValue: {
          handleThreadUiAction: async (approval: unknown) => {
            approvals.push(approval);
          },
        },
      },
      { provide: BotChatAnswersService, useValue: {} },
      { provide: BotChatThreadsService, useValue: {} },
      {
        inject: [DiscordChatTransport],
        provide: BotChatTransportsService,
        useFactory: (transport: DiscordChatTransport) => ({
          get: () => transport,
        }),
      },
    ]));
  });

  afterEach(async () => {
    await app.close();
  });

  it('offers a person with no linked account a private link, and runs nothing', async () => {
    const response = await post(command('Write a post', BOB_IN_A_SERVER));

    expect(response.body).toEqual({ data: { flags: 64 }, type: 5 });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      flags: 64,
      message: {
        components: [
          {
            components: [
              {
                label: 'Connect to Genfeed',
                url: 'https://app.example/connect/1',
              },
            ],
          },
        ],
        content: expect.stringContaining('Connect your Discord account'),
      },
      to: 'token-1',
    });
    expect(turns).toEqual([]);
  });

  it('does not let someone else press a person’s button, which keeps working', async () => {
    const [publish] = await module.get(BotChatButtonsService).save(ADAS_CARD);
    links.set(BOB.id, { ...ADAS_LINK, linkId: 'link-2', userId: 'user-2' });

    const response = await post(
      press(publish?.data ?? '', 'press-1', BOB_IN_A_SERVER),
    );

    expect(response.body).toEqual({ type: 6 });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent).toEqual([
      {
        flags: 64,
        message: {
          content: 'This button no longer works. Write to me to go on.',
          flags: 64,
        },
        to: 'token-press-1',
      },
    ]);
    expect(approvals).toEqual([]);

    await post(press(publish?.data ?? '', 'press-2', IN_A_SERVER));

    await vi.waitFor(() => expect(approvals).toHaveLength(1));
    expect(approvals[0]).toMatchObject({ threadId: 'thread-1' });
  });
});
