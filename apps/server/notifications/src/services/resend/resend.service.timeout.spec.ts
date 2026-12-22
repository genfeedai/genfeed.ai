import { DEFAULT_PLATFORM_FEATURE_SETTINGS } from '@genfeedai/contracts/constants';
import { sleep } from '@genfeedai/helpers/async/sleep';
import { LoggerService } from '@libs/logger/logger.service';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@notifications/config/config.service';
import { ResendService } from '@notifications/services/resend/resend.service';
import { NotificationRuntimeSettingsService } from '@notifications/services/runtime-settings/notification-runtime-settings.service';

// The real SDK runs here, against a provider that never answers: only the
// signal the service passes can end the request. Nothing leaves the process.
describe('ResendService with a provider that stops answering', () => {
  /** How long the API waits for a delivery before it gives up. */
  const CALLER_WAIT_MS = 10_000;

  const abortAfter = AbortSignal.timeout.bind(AbortSignal);
  const fetchMock = vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () =>
          reject(init.signal?.reason),
        );
      }),
  );
  const getSettings = vi.fn();
  let requestedTimeouts: number[];
  let service: ResendService;

  const message = {
    html: '<p>Hello</p>',
    subject: 'Hello',
    to: 'person@example.test',
  };

  beforeEach(async () => {
    requestedTimeouts = [];
    fetchMock.mockClear();
    getSettings
      .mockReset()
      .mockResolvedValue(DEFAULT_PLATFORM_FEATURE_SETTINGS);
    vi.stubGlobal('fetch', fetchMock);
    // Records the wait the service asks for, then cuts it short.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
      requestedTimeouts.push(milliseconds);
      return abortAfter(20);
    });

    const module = await Test.createTestingModule({
      providers: [
        ResendService,
        {
          provide: ConfigService,
          useValue: {
            get: () => 're_test',
            isDevelopment: false,
            isResendEnabled: () => true,
          },
        },
        {
          provide: NotificationRuntimeSettingsService,
          useValue: { get: getSettings },
        },
        {
          provide: LoggerService,
          useValue: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
        },
      ],
    }).compile();
    service = module.get(ResendService);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const sentIdempotencyKey = () =>
    new Headers(fetchMock.mock.calls[0]?.[1].headers).get('Idempotency-Key');

  it('gives up on a single send as retryable, before the caller does', async () => {
    await expect(
      service.sendEmail({ ...message, idempotencyKey: 'notice-1' }),
    ).rejects.toMatchObject({ retryable: true, statusCode: null });
    expect(requestedTimeouts).toHaveLength(1);
    expect(requestedTimeouts[0]).toBeLessThan(CALLER_WAIT_MS);
    // The retry carries the same key, so the provider can drop a second copy.
    expect(sentIdempotencyKey()).toBe('notice-1');
  }, 2000);

  it('gives up on a single send that has no idempotency key', async () => {
    await expect(service.sendEmail(message)).rejects.toMatchObject({
      retryable: true,
      statusCode: null,
    });
  }, 2000);

  it.each([
    ['a single send', () => service.sendEmail(message)],
    [
      'a batch',
      () =>
        service.sendEmailBatch({
          idempotencyKey: 'batch-1',
          messages: [message],
        }),
    ],
  ])(
    'counts a slow settings lookup against the deadline of %s',
    async (_name, send) => {
      vi.useFakeTimers();
      vi.mocked(AbortSignal.timeout).mockImplementation((milliseconds) => {
        const controller = new AbortController();
        void sleep(milliseconds).then(() =>
          controller.abort(new DOMException('Timed out', 'TimeoutError')),
        );
        return controller.signal;
      });
      // Slow, but inside the lookup's own 3s limit.
      getSettings.mockImplementation(async () => {
        await sleep(2_500);
        return DEFAULT_PLATFORM_FEATURE_SETTINGS;
      });
      const gaveUp = vi.fn();
      void send().catch(gaveUp);

      await vi.advanceTimersByTimeAsync(CALLER_WAIT_MS - 1);

      expect(fetchMock).toHaveBeenCalledOnce();
      expect(gaveUp).toHaveBeenCalledOnce();
    },
  );

  it('reports a batch as unconfirmed so its key is replayed', async () => {
    await expect(
      service.sendEmailBatch({
        idempotencyKey: 'batch-1',
        messages: [message],
      }),
    ).rejects.toMatchObject({
      message: 'Email batch delivery unconfirmed',
      status: 503,
    });
    expect(requestedTimeouts[0]).toBeLessThan(CALLER_WAIT_MS);
    expect(sentIdempotencyKey()).toBe('batch-1');
  }, 2000);
});
