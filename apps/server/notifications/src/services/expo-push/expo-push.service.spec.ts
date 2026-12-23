import { LoggerService } from '@libs/logger/logger.service';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  ExpoPushDeliveryError,
  ExpoPushService,
} from '@notifications/services/expo-push/expo-push.service';

describe('ExpoPushService', () => {
  let service: ExpoPushService;
  let loggerService: {
    error: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    loggerService = { error: vi.fn(), warn: vi.fn() };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ExpoPushService,
        { provide: LoggerService, useValue: loggerService },
      ],
    }).compile();

    service = module.get(ExpoPushService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns empty counts when no messages are provided without calling fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(service.sendPushMessages({ messages: [] })).resolves.toEqual({
      deliveredCount: 0,
      invalidTokens: [],
      ticketIds: [],
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('delivers valid messages and collects DeviceNotRegistered tokens from Expo tickets', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            { id: 'ticket-1', status: 'ok' },
            {
              details: { error: 'DeviceNotRegistered' },
              message: 'token expired',
              status: 'error',
            },
            {
              details: { error: 'MessageRateExceeded' },
              message: 'throttled',
              status: 'error',
            },
          ],
        }),
        {
          headers: { 'Content-Type': 'application/json' },
          status: 200,
        },
      ),
    );

    const result = await service.sendPushMessages({
      messages: [
        {
          body: 'Drafts are ready for review.',
          data: { topic: 'publishing.drafts_ready' },
          title: 'Drafts ready',
          to: 'ExponentPushToken[valid-1]',
        },
        {
          body: 'Drafts are ready for review.',
          data: { topic: 'publishing.drafts_ready' },
          title: 'Drafts ready',
          to: 'ExponentPushToken[stale-2]',
        },
        {
          body: 'Drafts are ready for review.',
          data: { topic: 'publishing.drafts_ready' },
          title: 'Drafts ready',
          to: 'ExponentPushToken[throttled-3]',
        },
      ],
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      'https://exp.host/--/api/v2/push/send',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(result).toEqual({
      deliveredCount: 1,
      invalidTokens: ['ExponentPushToken[stale-2]'],
      ticketIds: ['ticket-1'],
    });
    expect(loggerService.warn).toHaveBeenCalledExactlyOnceWith(
      'Expo rejected a push message',
      expect.objectContaining({ errorCode: 'MessageRateExceeded' }),
    );
  });

  it('forwards the badge, including zero, and the custom sound', async () => {
    const bodies: unknown[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      bodies.push(...JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({ data: [{ id: 't', status: 'ok' }] }),
      );
    });
    const message = { body: 'Body', title: 'Title', to: 'token' };
    await service.sendPushMessages({
      messages: [{ ...message, badge: 0, sound: 'notification.wav' }],
    });
    await service.sendPushMessages({ messages: [message] });

    expect(bodies).toEqual([
      { ...message, badge: 0, sound: 'notification.wav' },
      { ...message, sound: 'default' },
    ]);
  });

  it('throws a retryable ExpoPushDeliveryError on 5xx responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('upstream failure', { status: 503 }),
    );

    await expect(
      service.sendPushMessages({
        messages: [
          {
            body: 'Body',
            title: 'Title',
            to: 'ExponentPushToken[valid-1]',
          },
        ],
      }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof ExpoPushDeliveryError &&
        error.retryable === true &&
        error.statusCode === 503,
    );
  });

  it('throws a non-retryable ExpoPushDeliveryError on 400 responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('bad request', { status: 400 }),
    );

    await expect(
      service.sendPushMessages({
        messages: [
          {
            body: 'Body',
            title: 'Title',
            to: 'ExponentPushToken[valid-1]',
          },
        ],
      }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof ExpoPushDeliveryError &&
        error.retryable === false &&
        error.statusCode === 400,
    );
  });
});
