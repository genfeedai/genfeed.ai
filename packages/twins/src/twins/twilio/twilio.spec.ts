import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTwins, type TwinsEngine } from '../../engine.js';
import { proxiedRequest } from '../../testing/proxy-client.js';
import { createTwilioTwin } from './index.js';

const MESSAGES_URL =
  'https://api.twilio.com/2010-04-01/Accounts/AC-twin/Messages';
const CONTENT_URL = 'https://content.twilio.com/v1/Content';
const TYPING_URL = 'https://messaging.twilio.com/v3/Indicators/Typing.json';

const basic = (token: string) =>
  `Basic ${Buffer.from(`AC-twin:${token}`).toString('base64')}`;
const AUTHORIZATION = basic(`twin-${randomBytes(6).toString('hex')}`);

let engine: TwinsEngine;

beforeAll(async () => {
  engine = await startTwins({ twins: [createTwilioTwin()] });
});

afterAll(async () => {
  await engine.close();
});

async function send(
  fields: Record<string, string>,
  authorization = AUTHORIZATION,
) {
  const response = await proxiedRequest(engine, `${MESSAGES_URL}.json`, {
    body: new URLSearchParams({
      From: 'whatsapp:+15550000001',
      To: 'whatsapp:+15550000002',
      ...fields,
    }).toString(),
    headers: {
      authorization,
      'content-type': 'application/x-www-form-urlencoded',
    },
    method: 'POST',
  });
  return { body: JSON.parse(response.body), status: response.status };
}

async function postJson(url: string, body: Record<string, unknown>) {
  const response = await proxiedRequest(engine, url, {
    body: JSON.stringify(body),
    headers: {
      authorization: AUTHORIZATION,
      'content-type': 'application/json',
    },
    method: 'POST',
  });
  return { body: JSON.parse(response.body), status: response.status };
}

describe('Twilio twin', () => {
  it('queues a message and reads it back as delivered', async () => {
    const sent = await send({ Body: 'Hello' });

    expect(sent.status).toBe(201);
    expect(sent.body).toMatchObject({ body: 'Hello', status: 'queued' });

    const read = await proxiedRequest(
      engine,
      `${MESSAGES_URL}/${sent.body.sid}.json`,
      { headers: { authorization: AUTHORIZATION } },
    );
    expect(JSON.parse(read.body)).toMatchObject({
      sid: sent.body.sid,
      status: 'delivered',
    });
  });

  it('refuses a wrong token and an empty message', async () => {
    const refused = await send({ Body: 'Hello' }, basic('twin-invalid'));
    const empty = await send({});

    expect([refused.status, refused.body.code]).toEqual([401, 20003]);
    expect([empty.status, empty.body.code]).toEqual([400, 21602]);
  });

  it('sends a stored message with the values it was given', async () => {
    const stored = await postJson(CONTENT_URL, {
      friendly_name: 'choice',
      language: 'en',
      types: {
        'twilio/quick-reply': {
          actions: [{ id: '{{2}}', title: '{{1}}' }],
          body: 'Press {{1}}',
        },
      },
      variables: { 1: 'Option 1', 2: 'option-1' },
    });
    const sent = await send({
      ContentSid: stored.body.sid,
      ContentVariables: JSON.stringify({ 1: 'Publish', 2: 'publish-1' }),
    });

    expect(stored.status).toBe(201);
    expect(sent.body.body).toBe('Press Publish');
  });

  it('refuses a stored message it does not have', async () => {
    const sent = await send({ ContentSid: 'HX-gone' });

    expect([sent.status, sent.body.code]).toEqual([400, 21655]);
  });

  it('accepts typing for a received message', async () => {
    const typing = await postJson(TYPING_URL, {
      channel: 'whatsapp',
      messageId: 'SM-received',
    });

    expect(typing.body).toEqual({ success: true });
  });

  it('answers a chat link with the text it puts in the chat box', async () => {
    const page = await proxiedRequest(
      engine,
      'https://wa.me/15550000001?text=%2Flink%20ABC123',
    );

    expect(page.body).toBe('/link ABC123');
  });
});
