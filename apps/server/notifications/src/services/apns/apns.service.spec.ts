import type { IPushDeliveryMessage } from '@genfeedai/contracts/interfaces';
import {
  ApnsService,
  ApnsUnavailableError,
} from '@notifications/services/apns/apns.service';
import { exportPKCS8, generateKeyPair, jwtVerify } from 'jose';

const PRODUCTION = 'https://api.push.apple.com';
const SANDBOX = 'https://api.sandbox.push.apple.com';

type AppleAnswer = { reason?: string; status: number };

/** What each of Apple's servers answers for a token; 200 when not listed. */
let answers: Record<string, AppleAnswer>;
let received: Array<{
  body: unknown;
  headers: Headers;
  origin: string;
  token: string;
}>;
let logs: unknown[][];
const { privateKey, publicKey } = await generateKeyPair('ES256', {
  extractable: true,
});
const credentials = JSON.stringify({
  keyId: 'KEY1234567',
  privateKey: await exportPKCS8(privateKey),
  teamId: 'TEAM123456',
});

async function createService(serialized: string | undefined) {
  const log = (...entry: unknown[]) => logs.push(entry);
  const service = new ApnsService(
    { get: () => serialized } as never,
    { error: log, warn: log } as never,
  );
  await service.onModuleInit();
  return service;
}

function message(to: string, extra: Partial<IPushDeliveryMessage> = {}) {
  return { body: 'Body', title: 'Title', to, ...extra };
}

beforeEach(() => {
  answers = {};
  received = [];
  logs = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const token = url.pathname.replace('/3/device/', '');
    received.push({
      body: JSON.parse(String(init?.body)),
      headers: new Headers(init?.headers),
      origin: url.origin,
      token,
    });
    const { reason, status } = answers[`${url.origin} ${token}`] ?? {
      status: 200,
    };
    if (status === 0) throw new TypeError('fetch failed');
    return new Response(reason ? JSON.stringify({ reason }) : null, {
      headers: { 'apns-id': `id-${token}` },
      status,
    });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('ApnsService', () => {
  it('sends the alert, badge, sound and data the app reads, signed with our key', async () => {
    const service = await createService(credentials);
    const data = { id: 'run_42', topic: 'publishing.published' };

    await expect(
      service.sendPushMessages({
        messages: [
          message('aa01', { badge: 0, data, sound: 'notification.wav' }),
        ],
      }),
    ).resolves.toEqual({
      deliveredCount: 1,
      invalidTokens: [],
      isConfigured: true,
      messageIds: ['id-aa01'],
    });

    const [request] = received;
    expect(request.origin).toBe(PRODUCTION);
    expect(request.body).toEqual({
      aps: {
        alert: { body: 'Body', title: 'Title' },
        badge: 0,
        sound: 'notification.wav',
      },
      body: data,
    });
    expect(request.headers.get('apns-topic')).toBe('ai.genfeed.mobile');
    expect(request.headers.get('apns-push-type')).toBe('alert');
    const token = request.headers.get('authorization')?.replace('bearer ', '');
    const verified = await jwtVerify(String(token), publicKey);
    expect(verified.protectedHeader).toEqual({
      alg: 'ES256',
      kid: 'KEY1234567',
    });
    expect(verified.payload.iss).toBe('TEAM123456');
  });

  it('tries the sandbox for a token production does not know', async () => {
    answers[`${PRODUCTION} de01`] = { reason: 'BadDeviceToken', status: 400 };
    const service = await createService(credentials);

    await expect(
      service.sendPushMessages({ messages: [message('de01')] }),
    ).resolves.toMatchObject({ deliveredCount: 1, invalidTokens: [] });
    expect(received.map(({ origin }) => origin)).toEqual([PRODUCTION, SANDBOX]);
  });

  it('retires only tokens Apple says are dead', async () => {
    answers = {
      [`${PRODUCTION} 0001`]: { reason: 'Unregistered', status: 410 },
      [`${PRODUCTION} 0002`]: { reason: 'BadDeviceToken', status: 400 },
      [`${SANDBOX} 0002`]: { reason: 'BadDeviceToken', status: 400 },
      [`${PRODUCTION} 0003`]: { reason: 'PayloadTooLarge', status: 413 },
      [`${PRODUCTION} 0004`]: { reason: 'BadDeviceToken', status: 400 },
      [`${SANDBOX} 0004`]: { reason: 'BadEnvironmentKeyInToken', status: 403 },
    };
    const service = await createService(credentials);

    await expect(
      service.sendPushMessages({
        messages: ['0001', '0002', '0003', '0004', 'aa01'].map((token) =>
          message(token),
        ),
      }),
    ).resolves.toMatchObject({
      deliveredCount: 1,
      invalidTokens: ['0001', '0002'],
    });
    expect(logs.map(([, context]) => context)).toEqual([
      expect.objectContaining({ reason: 'PayloadTooLarge' }),
      expect.objectContaining({ reason: 'BadEnvironmentKeyInToken' }),
    ]);
  });

  it('keeps the phones when Apple refuses our key', async () => {
    answers[`${PRODUCTION} aa01`] = {
      reason: 'InvalidProviderToken',
      status: 403,
    };
    const service = await createService(credentials);
    await expect(
      service.sendPushMessages({ messages: [message('aa01')] }),
    ).resolves.toMatchObject({ deliveredCount: 0, invalidTokens: [] });
  });

  it.each([
    ['an outage', 503],
    ['rate limiting', 429],
    ['a lost connection', 0],
  ])('asks for a retry after %s', async (_name, status) => {
    answers[`${PRODUCTION} aa01`] = { status };
    const service = await createService(credentials);
    await expect(
      service.sendPushMessages({ messages: [message('aa01')] }),
    ).rejects.toBeInstanceOf(ApnsUnavailableError);
  });

  it('does not ask for a retry that would notify another phone twice', async () => {
    answers[`${PRODUCTION} aa02`] = { status: 503 };
    const service = await createService(credentials);
    await expect(
      service.sendPushMessages({
        messages: [message('aa01'), message('aa02')],
      }),
    ).resolves.toMatchObject({ deliveredCount: 1, invalidTokens: [] });
  });

  it('reuses its signed token and replaces it before Apple expires it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const service = await createService(credentials);
    const send = () =>
      service.sendPushMessages({ messages: [message('aa01')] });
    await send();
    vi.advanceTimersByTime(30 * 60_000);
    await send();
    vi.advanceTimersByTime(20 * 60_000);
    await send();

    const [first, second, third] = received.map(({ headers }) =>
      headers.get('authorization'),
    );
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['not JSON', 'super-private-value'],
    ['incomplete', '{"privateKey":"super-private-value"}'],
    [
      'not a key',
      '{"keyId":"KEY1234567","teamId":"TEAM123456","privateKey":"super-private-value"}',
    ],
  ])(
    'starts without push when the key is %s, and logs no part of it',
    async (_name, serialized) => {
      const service = await createService(serialized);
      await expect(
        service.sendPushMessages({ messages: [message('aa01')] }),
      ).resolves.toEqual({
        deliveredCount: 0,
        invalidTokens: [],
        isConfigured: false,
        messageIds: [],
      });
      expect(received).toEqual([]);
      expect(JSON.stringify(logs)).toContain('push notifications are off');
      expect(JSON.stringify(logs)).not.toContain('super-private-value');
    },
  );
});
