import 'reflect-metadata';

import { createHmac } from 'node:crypto';
import { FacebookWebhookService } from '@api/collections/social-inbox/services/facebook-webhook.service';
import { SocialInboxSyncWorkflowService } from '@api/collections/social-inbox/services/social-inbox-sync-workflow.service';
import { FacebookWebhookController } from '@api/endpoints/webhooks/facebook/webhooks.facebook.controller';
import { MessengerBotAdapter } from '@api/services/bot-gateway/adapters/messenger-bot.adapter';
import { BotGatewayService } from '@api/services/bot-gateway/bot-gateway.service';
import { BotChatService } from '@api/services/bot-gateway/chat/bot-chat.service';
import { MessengerChatTransport } from '@api/services/bot-gateway/chat/messenger-chat.transport';
import { MessengerEventsService } from '@api/services/bot-gateway/services/messenger-events.service';
import { CacheService } from '@api/services/cache/cache.service';
import { MessengerBotApiService } from '@api/services/integrations/facebook/services/messenger-bot-api.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BotCommandType } from '@genfeedai/contracts';
import type { IBotResponse } from '@genfeedai/contracts/interfaces';
import { asConfigService } from '@libs/config/config.mock';
import { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { RedisService } from '@libs/redis/redis.service';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const APP_SECRET = 'app-secret';
const PATH = '/v1/webhooks/facebook';
const BOT_PAGE = '1010';
const BRAND_PAGE = '2020';
const ADA = '24601000000001234';

function page(id: string, ...events: Array<Record<string, unknown>>) {
  return {
    entry: [
      {
        id,
        messaging: events.map((event) => ({
          recipient: { id },
          sender: { id: ADA },
          timestamp: 1_700_000_000_000,
          ...event,
        })),
        time: 1_700_000_000_000,
      },
    ],
    object: 'page',
  };
}

function text(content: string, mid = 'm_1') {
  return { message: { mid, text: content } };
}

/** Meta's documented rule, written out on its own. */
function sign(body: string, secret = APP_SECRET): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

describe("the Facebook webhook, for Genfeed's own Page", () => {
  let app: INestApplication;
  let settings: Record<string, string | undefined>;
  let messages: unknown[];
  let presses: unknown[];
  let commands: unknown[];
  /** Pages whose brand inbox was looked up for a sync. */
  let syncedPages: unknown[];
  let failingTexts: Set<string>;
  let isCommandFailing: boolean;
  let reply: IBotResponse;
  /** What the person reads in the chat. */
  let sent: string[];

  const post = (
    payload: unknown,
    signature = sign(JSON.stringify(payload)),
  ): request.Test =>
    request(app.getHttpServer())
      .post(PATH)
      .set('X-Hub-Signature-256', signature)
      .type('json')
      .send(JSON.stringify(payload));

  beforeEach(async () => {
    messages = [];
    presses = [];
    commands = [];
    syncedPages = [];
    sent = [];
    failingTexts = new Set();
    isCommandFailing = false;
    reply = { message: 'Connected.', type: 'text' };
    settings = {
      FACEBOOK_APP_SECRET: APP_SECRET,
      MESSENGER_PAGE_ACCESS_TOKEN: 'page-token',
      MESSENGER_PAGE_ID: BOT_PAGE,
    };
    const claims = new Set<string>();
    const module = await Test.createTestingModule({
      controllers: [FacebookWebhookController],
      providers: [
        FacebookWebhookService,
        MessengerBotAdapter,
        MessengerChatTransport,
        MessengerEventsService,
        {
          provide: CacheService,
          useValue: {
            claimOnce: async (key: string) => {
              if (claims.has(key)) return 'duplicate';
              claims.add(key);
              return 'claimed';
            },
            del: async (key: string) => claims.delete(key),
          },
        },
        {
          provide: ConfigService,
          useValue: asConfigService({ get: (key: string) => settings[key] }),
        },
        { provide: LoggerService, useValue: createMockLogger() },
        {
          provide: PrismaService,
          useValue: {
            credential: {
              findMany: async (query: { where: { externalId: string } }) => {
                syncedPages.push(query.where.externalId);
                return [];
              },
            },
          },
        },
        { provide: RedisService, useValue: {} },
        { provide: SocialInboxSyncWorkflowService, useValue: {} },
        {
          provide: MessengerBotApiService,
          useValue: {
            sendText: async (_recipientId: string, content: string) => {
              sent.push(content);
            },
          },
        },
        {
          provide: BotChatService,
          useValue: {
            handleMessage: async (message: { text: string }) => {
              if (failingTexts.has(message.text)) throw new Error('db down');
              messages.push(message);
            },
            handlePress: async (press: unknown) => {
              presses.push(press);
            },
          },
        },
        {
          provide: BotGatewayService,
          useValue: {
            handleInteraction: async (_platform: string, event: unknown) => {
              if (isCommandFailing) throw new Error('db down');
              commands.push(event);
              return reply;
            },
          },
        },
      ],
    }).compile();
    app = module.createNestApplication({ bodyParser: false, logger: false });
    app.setGlobalPrefix('v1');
    app.use(PATH, express.raw({ type: 'application/json' }));
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it("hands a person's message to the agent, and not to a brand's inbox", async () => {
    const response = await post(page(BOT_PAGE, text('Crème brûlée reel')));

    expect(response.status).toBe(200);
    expect(messages).toEqual([
      expect.objectContaining({
        messageId: 'm_1',
        remoteUserId: ADA,
        text: 'Crème brûlée reel',
      }),
    ]);
    expect(syncedPages).toEqual([]);
  });

  it("leaves a brand's customer messages to its inbox", async () => {
    await post(page(BRAND_PAGE, text('Do you ship?'), text('/start', 'm_2')));

    expect(syncedPages).toEqual([BRAND_PAGE]);
    expect(messages).toEqual([]);
    expect(commands).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('answers nobody while no Page is set', async () => {
    settings.MESSENGER_PAGE_ID = undefined;

    await post(page(BOT_PAGE, text('Hello')));

    expect(messages).toEqual([]);
    expect(syncedPages).toEqual([BOT_PAGE]);
  });

  it.each([
    ['another secret', (body: string) => sign(body, 'other')],
    ['another body', () => sign('{}')],
    ['no signature', () => ''],
  ])('refuses a delivery with %s', async (_name, signature) => {
    const payload = page(BOT_PAGE, text('Hello'));

    const response = await post(payload, signature(JSON.stringify(payload)));

    expect(response.status).toBe(401);
    expect(messages).toEqual([]);
  });

  it('hands a button press to the agent', async () => {
    await post(page(BOT_PAGE, { postback: { mid: 'p1', payload: 'token:0' } }));

    expect(presses).toEqual([
      expect.objectContaining({ data: 'token:0', remoteUserId: ADA }),
    ]);
    expect(messages).toEqual([]);
  });

  it('runs a command once, however often Meta delivers it', async () => {
    reply.link = { label: 'Connect', url: 'https://app.example.com/c' };
    const delivery = page(BOT_PAGE, text('/link'));

    await post(delivery);
    await post(delivery);

    expect(commands).toHaveLength(1);
    expect(sent).toEqual(['Connected.\n\nConnect: https://app.example.com/c']);
  });

  it('runs a command again when the first delivery of it failed', async () => {
    const delivery = page(BOT_PAGE, text('/link'));
    isCommandFailing = true;
    expect((await post(delivery)).status).toBe(500);

    isCommandFailing = false;
    expect((await post(delivery)).status).toBe(200);

    expect(sent).toEqual(['Connected.']);
  });

  it('takes the other messages when one fails, and asks for the delivery again', async () => {
    failingTexts.add('first');

    const response = await post(
      page(BOT_PAGE, text('first', 'm_1'), text('second', 'm_2')),
    );

    expect(response.status).toBe(500);
    expect(messages).toEqual([expect.objectContaining({ text: 'second' })]);
  });

  it.each([
    [
      'a new chat',
      { postback: { payload: '/start', referral: { ref: 'abc123' } } },
    ],
    ['a chat that exists', { referral: { ref: 'abc123' } }],
  ])('reads the code of the connect link in %s', async (_name, opened) => {
    await post(page(BOT_PAGE, opened));

    expect(
      app.get(MessengerBotAdapter).parseMessage(commands[0]),
    ).toMatchObject({
      command: BotCommandType.LINK,
      isSharedChat: false,
      linkCode: 'abc123',
      platformUserId: ADA,
    });
  });
});
