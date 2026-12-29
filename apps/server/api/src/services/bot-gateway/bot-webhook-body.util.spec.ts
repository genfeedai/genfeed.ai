import { createApiJsonBodyParser } from '@api/helpers/utils/json-body-limit/json-body-limit.util';
import { createSignedBotWebhookBodyParser } from '@api/services/bot-gateway/bot-webhook-body.util';
import type { RawBodyRequest } from '@nestjs/common';
import express, { type Request, type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

const JSON_BODY = '{"type":1,  "id":"interaction-1"}';
const FORM_BODY =
  'payload=%7B%22type%22%3A%22block_actions%22%7D&token=legacy+token';

/** The API's own parsers, mounted after the signed-webhook parser. */
const API_PARSERS: RequestHandler[] = [
  express.urlencoded({ extended: false, limit: '1mb' }),
  createApiJsonBodyParser('v1'),
];

/** An app that echoes what the handler would see. */
function appWith(parsers: RequestHandler[]): express.Express {
  const app = express();
  for (const parser of parsers) {
    app.use(parser);
  }
  app.use((req: RawBodyRequest<Request>, res) => {
    res.json({ body: req.body ?? null, raw: req.rawBody?.toString() ?? null });
  });
  return app;
}

const withSignedParser = () =>
  appWith([createSignedBotWebhookBodyParser('v1'), ...API_PARSERS]);

describe('signed chat-app webhook bodies', () => {
  it.each([
    '/v1/webhooks/bot/discord',
    '/v1/webhooks/bot/slack',
    '/v1/webhooks/bot/slack/',
    '/V1/WEBHOOKS/BOT/DISCORD?x=1',
  ])('keeps the JSON bytes of %s for the signature check', async (url) => {
    const response = await request(withSignedParser())
      .post(url)
      .type('json')
      .send(JSON_BODY);

    expect(response.body).toEqual({
      body: { id: 'interaction-1', type: 1 },
      raw: JSON_BODY,
    });
  });

  it('keeps the bytes of a Slack form post and reads its fields', async () => {
    const response = await request(withSignedParser())
      .post('/v1/webhooks/bot/slack')
      .type('form')
      .send(FORM_BODY);

    expect(response.body).toEqual({
      body: { payload: '{"type":"block_actions"}', token: 'legacy token' },
      raw: FORM_BODY,
    });
  });

  it('is needed: the API parsers alone drop the bytes', async () => {
    const response = await request(appWith(API_PARSERS))
      .post('/v1/webhooks/bot/discord')
      .type('json')
      .send(JSON_BODY);

    expect(response.body.raw).toBeNull();
  });

  it.each([
    ['/v1/webhooks/bot/telegram', 'post'],
    ['/v1/webhooks/bot/discord/extra', 'post'],
    ['/v1/webhooks/bot/discords', 'post'],
    ['/v1/webhooks/bot/discord', 'put'],
    ['/webhooks/bot/discord', 'post'],
  ] as const)('leaves %s (%s) to the API parsers', async (url, method) => {
    const response = await request(withSignedParser())
      [method](url)
      .type('json')
      .send(JSON_BODY);

    expect(response.body.raw).toBeNull();
  });

  it('refuses a body that is not valid JSON', async () => {
    const response = await request(withSignedParser())
      .post('/v1/webhooks/bot/discord')
      .type('json')
      .send('{"type":');

    expect(response.status).toBe(400);
  });
});
