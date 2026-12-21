import 'reflect-metadata';

import { createHmac } from 'node:crypto';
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
import { CacheService } from '@api/services/cache/cache.service';
import { WhatsappService } from '@api/services/integrations/whatsapp/services/whatsapp.service';
import { BotCommandType } from '@genfeedai/contracts';
import type { IBotResponse } from '@genfeedai/contracts/interfaces';
import { asConfigService } from '@libs/config/config.mock';
import { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { safeFetch } from '@libs/security/destination-guard';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@libs/security/destination-guard', () => ({ safeFetch: vi.fn() }));

const AUTH_TOKEN = 'auth-token';
const PATH = '/v1/webhooks/bot/whatsapp';
const ADA = '+15551234567';
/** Every field Twilio sends is signed, also the ones the bot does not read. */
const FIELDS = {
  Body: 'Crème brûlée & 100% café\nnow + later',
  From: `whatsapp:${ADA}`,
  MessageSid: 'SM7',
  NumMedia: '0',
  ProfileName: 'Ada',
  SmsStatus: 'received',
  To: 'whatsapp:+14155238886',
};

/** Twilio's documented rule, written out on its own. */
function sign(fields: Record<string, string>, token = AUTH_TOKEN): string {
  const signed = Object.keys(fields)
    .sort()
    .reduce(
      (text, name) => text + name + fields[name],
      `https://hooks.example.com${PATH}`,
    );
  return createHmac('sha1', token).update(signed).digest('base64');
}

describe('the WhatsApp webhook', () => {
  let app: INestApplication;
  let settings: Record<string, string | undefined>;
  let messages: unknown[];
  let presses: unknown[];
  let isDatabaseDown: boolean;
  let reply: IBotResponse;
  /** What the person reads in the chat. */
  let sent: Array<Record<string, string | undefined>>;

  const post = (
    fields: Record<string, string>,
    signature = sign(fields),
  ): request.Test =>
    request(app.getHttpServer())
      .post(PATH)
      .set('X-Twilio-Signature', signature)
      .type('form')
      .send(fields);

  beforeEach(async () => {
    messages = [];
    presses = [];
    sent = [];
    isDatabaseDown = false;
    reply = { message: 'Connected.', type: 'text' };
    settings = {
      GENFEEDAI_WEBHOOKS_URL: 'https://hooks.example.com/',
      WHATSAPP_TWILIO_ACCOUNT_SID: 'AC1',
      WHATSAPP_TWILIO_AUTH_TOKEN: AUTH_TOKEN,
      WHATSAPP_TWILIO_PHONE_NUMBER: '+14155238886',
    };
    const module = await Test.createTestingModule({
      controllers: [BotGatewayController],
      providers: [
        WhatsappBotAdapter,
        WhatsappChatTransport,
        { provide: CacheService, useValue: {} },
        {
          provide: ConfigService,
          useValue: asConfigService({ get: (key: string) => settings[key] }),
        },
        { provide: LoggerService, useValue: createMockLogger() },
        {
          provide: WhatsappService,
          useValue: {
            sendMediaMessage: async (message: (typeof sent)[number]) => {
              sent.push(message);
            },
            sendTextMessage: async (message: (typeof sent)[number]) => {
              sent.push(message);
            },
          },
        },
        {
          provide: BotChatService,
          useValue: {
            handleMessage: async (message: unknown) => {
              if (isDatabaseDown) throw new Error('database down');
              messages.push(message);
            },
            handlePress: async (press: unknown) => {
              presses.push(press);
            },
          },
        },
        {
          provide: BotGatewayService,
          useValue: { handleInteraction: async () => reply },
        },
        { provide: DiscordBotAdapter, useValue: {} },
        { provide: DiscordChatInteractionsService, useValue: {} },
        { provide: SlackBotAdapter, useValue: {} },
        {
          provide: SlackChatEventsService,
          useValue: { answer: async () => null },
        },
        { provide: TelegramBotAdapter, useValue: {} },
        { provide: TelegramChatTransport, useValue: {} },
        { provide: TelegramGroupConnectService, useValue: {} },
      ],
    }).compile();
    app = module.createNestApplication({ bodyParser: false, logger: false });
    app.setGlobalPrefix('v1');
    app.use(express.urlencoded({ extended: false }));
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.mocked(safeFetch).mockReset();
  });

  it('hands a signed message to the agent and answers Twilio with nothing to say', async () => {
    const response = await post(FIELDS);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('text/xml');
    expect(response.text).toBe('<Response/>');
    expect(messages).toEqual([
      expect.objectContaining({
        messageId: 'SM7',
        remoteUserId: ADA,
        text: FIELDS.Body,
      }),
    ]);
    expect(sent).toEqual([]);
  });

  it('hands a button press to the agent', async () => {
    await post({ ...FIELDS, Body: 'Approve', ButtonPayload: 'token:0' });

    expect(presses).toEqual([
      expect.objectContaining({ data: 'token:0', remoteUserId: ADA }),
    ]);
    expect(messages).toEqual([]);
  });

  it.each([
    ['another token', () => post(FIELDS, sign(FIELDS, 'other'))],
    [
      'another sender',
      () => post({ ...FIELDS, From: 'whatsapp:+1999' }, sign(FIELDS)),
    ],
    ['an added field', () => post({ ...FIELDS, Extra: '1' }, sign(FIELDS))],
    ['no signature', () => post(FIELDS, '')],
  ])('refuses a request with %s', async (_name, send) => {
    expect((await send()).status).toBe(401);
    expect(messages).toEqual([]);
  });

  it.each(['WHATSAPP_TWILIO_AUTH_TOKEN', 'GENFEEDAI_WEBHOOKS_URL'])(
    'refuses everything without %s',
    async (key) => {
      settings[key] = undefined;

      expect((await post(FIELDS, sign(FIELDS, ''))).status).toBe(401);
      expect(messages).toEqual([]);
    },
  );

  it('fails when the message was not taken, so Twilio sends it again', async () => {
    isDatabaseDown = true;

    expect((await post(FIELDS)).status).toBe(500);
  });

  it('answers a command in the chat, with its link', async () => {
    reply.link = { label: 'Connect', url: 'https://app.example.com/c' };

    await post({ ...FIELDS, Body: '/link' });

    expect(messages).toEqual([]);
    expect(sent).toEqual([
      { body: 'Connected.\n\nConnect: https://app.example.com/c', to: ADA },
    ]);
  });

  it('sends the words when the file is one WhatsApp refuses', async () => {
    reply = {
      mediaType: 'video',
      mediaUrl: 'https://cdn.example.com/v.mp4',
      message: 'Your video',
      type: 'media',
    };
    vi.mocked(safeFetch).mockResolvedValue(new Response('', { status: 404 }));

    await post({ ...FIELDS, Body: '/prompt_video a cat' });

    expect(sent).toEqual([{ body: 'Your video', to: ADA }]);
  });

  it('reads the code of the link that the web app opens', () => {
    expect(
      app.get(WhatsappBotAdapter).parseMessage({
        ...FIELDS,
        Body: '/link abc123',
      }),
    ).toMatchObject({
      command: BotCommandType.LINK,
      isSharedChat: false,
      linkCode: 'abc123',
      platformUserId: ADA,
      platformUserLabel: `Ada (${ADA})`,
    });
  });
});
