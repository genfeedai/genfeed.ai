import type { ProviderCreditAlerts } from '@api/services/integrations/_shared/provider-credit-alerts.service';
import { PollTimeoutException } from '@api/shared/services/poll-until/poll-until.exception';
import type { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { of, throwError } from 'rxjs';
import { FalOutOfCreditError } from '../errors/fal-out-of-credit.error';
import { FalRequestFailedError } from '../errors/fal-request-failed.error';

const falConfig = vi.fn();
const falSubscribe = vi.fn();
const falCancel = vi.fn();

vi.mock('@fal-ai/client', () => ({
  fal: {
    config: falConfig,
    queue: { cancel: falCancel },
    subscribe: falSubscribe,
  },
}));

// Exercise the real transport-error guard rather than the global axios mock.
vi.unmock('axios');
const { FalService } = await import('./fal.service');

function createHarness(apiKey: string | null = 'env-key') {
  const configService = asConfigService({
    get: vi.fn((key: string) => (key === 'FAL_API_KEY' ? apiKey : undefined)),
  });
  const loggerService = createMockLogger();
  const signals = new Map<string, string>();
  const alerts = {
    refused: (provider: string) => signals.set(provider, 'refused'),
    recovered: (provider: string) => signals.delete(provider),
  } as unknown as ProviderCreditAlerts;
  const get = vi.fn();
  const post = vi.fn();
  const put = vi.fn();
  const httpService = { get, post, put } as unknown as HttpService;
  const poll = vi.fn().mockResolvedValue({
    attempts: 1,
    elapsedMs: 1,
    value: { status: 'COMPLETED' },
  });
  const pollUntilService = { poll } as unknown as PollUntilService;

  return {
    signals,
    get,
    loggerService,
    poll,
    post,
    put,
    service: new FalService(
      configService,
      loggerService,
      httpService,
      pollUntilService,
      alerts,
    ),
  };
}

describe('FalService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('configuration', () => {
    it('configures the SDK when an API key is present', () => {
      const { service } = createHarness();

      expect(falConfig).toHaveBeenCalledWith({ credentials: 'env-key' });
      expect(service.isConfigured()).toBe(true);
    });

    it('stays unconfigured when no API key is present', () => {
      const { service } = createHarness(null);

      expect(falConfig).not.toHaveBeenCalled();
      expect(service.isConfigured()).toBe(false);
    });

    it('refuses to generate without configuration', async () => {
      const { service } = createHarness(null);

      await expect(
        service.generateImage('fal-ai/flux', { prompt: 'a cat' }),
      ).rejects.toThrowError('fal.ai is not configured');
    });
  });

  describe('generateImage', () => {
    it('marks submission only after platform configuration succeeds', async () => {
      const onSubmissionStarted = vi.fn();
      const missing = createHarness(null).service;
      await expect(
        missing.generateImage(
          'fal-ai/flux',
          {},
          undefined,
          onSubmissionStarted,
        ),
      ).rejects.toThrow('not configured');
      expect(onSubmissionStarted).not.toHaveBeenCalled();
      const configured = createHarness().service;
      falSubscribe.mockImplementationOnce(async () => {
        expect(onSubmissionStarted).toHaveBeenCalledTimes(1);
        throw new Error('uncertain remote response');
      });
      await expect(
        configured.generateImage(
          'fal-ai/flux',
          {},
          undefined,
          onSubmissionStarted,
        ),
      ).rejects.toThrow('uncertain remote response');
    });

    it('reads the first entry of an images array', async () => {
      const { service } = createHarness();
      falSubscribe.mockResolvedValue({
        data: {
          images: [
            {
              content_type: 'image/png',
              height: 512,
              url: 'https://cdn.test/a.png',
              width: 512,
            },
          ],
        },
      });

      await expect(
        service.generateImage('fal-ai/flux', { prompt: 'a cat' }),
      ).resolves.toEqual({
        content_type: 'image/png',
        height: 512,
        url: 'https://cdn.test/a.png',
        width: 512,
      });
      expect(falSubscribe).toHaveBeenCalledWith(
        'fal-ai/flux',
        expect.objectContaining({
          input: { prompt: 'a cat' },
          logs: false,
        }),
      );
    });

    it('falls back to a singular image field', async () => {
      const { service } = createHarness();
      falSubscribe.mockResolvedValue({
        data: { image: { url: 'https://cdn.test/b.png' } },
      });

      await expect(
        service.generateImage('fal-ai/flux', {}),
      ).resolves.toMatchObject({ url: 'https://cdn.test/b.png' });
    });

    it('falls back to a bare url on the payload root', async () => {
      const { service } = createHarness();
      falSubscribe.mockResolvedValue({
        data: { content_type: 'image/webp', url: 'https://cdn.test/c.webp' },
      });

      await expect(
        service.generateImage('fal-ai/flux', {}),
      ).resolves.toMatchObject({
        content_type: 'image/webp',
        url: 'https://cdn.test/c.webp',
      });
    });

    it('logs and rethrows when the provider returns no image', async () => {
      const { loggerService, service } = createHarness();
      falSubscribe.mockResolvedValue({ data: {} });

      await expect(
        service.generateImage('fal-ai/flux', {}),
      ).rejects.toThrowError('fal.ai returned no image for model fal-ai/flux');
      expect(loggerService.error).toHaveBeenCalled();
    });

    it('logs and rethrows a provider error', async () => {
      const { loggerService, service } = createHarness();
      const providerError = new Error('model unavailable');
      falSubscribe.mockRejectedValue(providerError);

      await expect(
        service.generateImage('fal-ai/flux', {}),
      ).rejects.toThrowError(providerError);
      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('generateImage failed'),
        providerError,
      );
    });
  });

  describe('generateVideo', () => {
    it.each([
      { width: 1280, height: 720, duration: 4.75 },
      { width: 720, height: 1280, duration: 6 },
    ])('preserves actual video quantities %o', async (quantities) => {
      const { service } = createHarness();
      falSubscribe.mockResolvedValue({
        data: { video: { url: 'https://cdn.test/actual.mp4', ...quantities } },
      });
      await expect(
        service.generateVideo('bytedance/seedance-2.5/text-to-video', {
          width: 4096,
          height: 4096,
          duration: 30,
        }),
      ).resolves.toMatchObject(quantities);
    });

    it('omits invalid quantities instead of inferring them from the request', async () => {
      const { service } = createHarness();
      falSubscribe.mockResolvedValue({
        data: {
          video: {
            url: 'https://cdn.test/invalid.mp4',
            width: 0,
            height: 720.5,
            duration: Number.NaN,
          },
        },
      });
      const result = await service.generateVideo(
        'bytedance/seedance-2.5/text-to-video',
        { width: 1280, height: 720, duration: 5 },
      );
      expect(result).not.toHaveProperty('width');
      expect(result).not.toHaveProperty('height');
      expect(result).not.toHaveProperty('duration');
    });

    it('does not mark remote submission when platform credentials are missing', async () => {
      const { service, post } = createHarness(null);
      const started = vi.fn();
      await expect(
        service.generateVideo('fal-ai/kling', {}, undefined, started),
      ).rejects.toThrow('fal.ai is not configured');
      expect(started).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
      expect(falSubscribe).not.toHaveBeenCalled();
    });
    it('marks submission after configuration and before calling the SDK', async () => {
      const { service } = createHarness();
      const started = vi.fn();
      falSubscribe.mockImplementationOnce(async () => {
        expect(started).toHaveBeenCalledTimes(1);
        expect(started).toHaveBeenCalledWith();
        return { data: { video: { url: 'https://cdn.test/video.mp4' } } };
      });
      await service.generateVideo('fal-ai/kling', {}, undefined, started);
    });
    it('reads a singular video field', async () => {
      const { service } = createHarness();
      falSubscribe.mockResolvedValue({
        data: {
          video: { content_type: 'video/mp4', url: 'https://cdn.test/a.mp4' },
        },
      });

      await expect(
        service.generateVideo('fal-ai/kling', { prompt: 'a sunset' }),
      ).resolves.toEqual({
        content_type: 'video/mp4',
        url: 'https://cdn.test/a.mp4',
      });
    });

    it('falls back to the first entry of a videos array', async () => {
      const { service } = createHarness();
      falSubscribe.mockResolvedValue({
        data: { videos: [{ url: 'https://cdn.test/b.mp4' }] },
      });

      await expect(
        service.generateVideo('fal-ai/kling', {}),
      ).resolves.toMatchObject({ url: 'https://cdn.test/b.mp4' });
    });

    it('falls back to a bare url on the payload root', async () => {
      const { service } = createHarness();
      falSubscribe.mockResolvedValue({
        data: { url: 'https://cdn.test/c.mp4' },
      });

      await expect(
        service.generateVideo('fal-ai/kling', {}),
      ).resolves.toMatchObject({ url: 'https://cdn.test/c.mp4' });
    });

    it('logs and rethrows when the provider returns no video', async () => {
      const { loggerService, service } = createHarness();
      falSubscribe.mockResolvedValue({ data: {} });

      await expect(
        service.generateVideo('fal-ai/kling', {}),
      ).rejects.toThrowError('fal.ai returned no video for model fal-ai/kling');
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('run', () => {
    it('returns the raw SDK payload', async () => {
      const { service } = createHarness();
      falSubscribe.mockResolvedValue({ data: { anything: true } });

      await expect(service.run('fal-ai/any', { a: 1 })).resolves.toEqual({
        anything: true,
      });
    });

    it('refuses to run without configuration', async () => {
      const { service } = createHarness(null);

      await expect(service.run('fal-ai/any', {})).rejects.toThrowError(
        'fal.ai is not configured',
      );
    });

    it('bounds a stuck non-BYOK subscribe instead of hanging forever', async () => {
      vi.useFakeTimers();
      try {
        const { service } = createHarness();
        // fal's own `subscribe({ timeout })` option is documented as not
        // enforced by the SDK, so a never-resolving promise must be bounded
        // by our own race instead.
        falSubscribe.mockReturnValue(new Promise(() => {}));

        const runPromise = service.run('fal-ai/stuck', {});
        const assertion = expect(runPromise).rejects.toThrowError(
          /timed out after 240000ms for model fal-ai\/stuck/,
        );

        await vi.advanceTimersByTimeAsync(240_000);
        await assertion;
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('BYOK queue path', () => {
    it('submits, polls and fetches the result over the queue API', async () => {
      const { get, poll, post, service } = createHarness();
      post.mockReturnValue(of({ data: { request_id: 'req-1' } }));
      get.mockReturnValue(of({ data: { images: [{ url: 'https://x/a' }] } }));

      await expect(
        service.generateImage('fal-ai/flux', { prompt: 'a cat' }, 'byok-key'),
      ).resolves.toMatchObject({ url: 'https://x/a' });

      expect(post).toHaveBeenCalledWith(
        'https://queue.fal.run/fal-ai/flux',
        { prompt: 'a cat' },
        {
          headers: {
            Authorization: 'Key byok-key',
            'Content-Type': 'application/json',
          },
        },
      );
      expect(poll).toHaveBeenCalledTimes(1);
      expect(get).toHaveBeenCalledWith(
        'https://queue.fal.run/fal-ai/flux/requests/req-1',
        { headers: { Authorization: 'Key byok-key' } },
      );
      expect(falSubscribe).not.toHaveBeenCalled();
    });

    it('returns the submit payload directly when no request id comes back', async () => {
      const { get, post, service } = createHarness();
      post.mockReturnValue(
        of({ data: { images: [{ url: 'https://x/sync' }] } }),
      );

      await expect(
        service.generateImage('fal-ai/flux', {}, 'byok-key'),
      ).resolves.toMatchObject({ url: 'https://x/sync' });
      expect(get).not.toHaveBeenCalled();
    });

    it('translates a poll timeout into a fal.ai timeout error', async () => {
      const { poll, post, service } = createHarness();
      post.mockReturnValue(of({ data: { request_id: 'req-1' } }));
      poll.mockRejectedValue(new PollTimeoutException('too slow', 240_000));

      await expect(
        service.run('fal-ai/flux', {}, 'byok-key'),
      ).rejects.toThrowError('fal.ai request timed out');
    });

    it('propagates a non-timeout polling failure unchanged', async () => {
      const { poll, post, service } = createHarness();
      post.mockReturnValue(of({ data: { request_id: 'req-1' } }));
      poll.mockRejectedValue(new Error('fal.ai request failed: bad input'));

      await expect(
        service.run('fal-ai/flux', {}, 'byok-key'),
      ).rejects.toThrowError('fal.ai request failed: bad input');
    });

    it('completes only on a COMPLETED status and raises on FAILED', async () => {
      const { get, poll, post, service } = createHarness();
      post.mockReturnValue(of({ data: { request_id: 'req-1' } }));
      get.mockReturnValue(of({ data: { ok: true } }));

      await service.run('fal-ai/flux', {}, 'byok-key');

      const [fetchStatus, isDone] = poll.mock.calls[0] as [
        () => Promise<unknown>,
        (value: { status?: string; error?: string }) => boolean,
      ];

      get.mockReturnValue(of({ data: { status: 'IN_QUEUE' } }));
      await expect(fetchStatus()).resolves.toEqual({ status: 'IN_QUEUE' });
      expect(get).toHaveBeenCalledWith(
        'https://queue.fal.run/fal-ai/flux/requests/req-1/status',
        { headers: { Authorization: 'Key byok-key' } },
      );

      expect(isDone({ status: 'COMPLETED' })).toBe(true);
      expect(isDone({ status: 'IN_PROGRESS' })).toBe(false);
      expect(() => isDone({ error: 'bad input', status: 'FAILED' })).toThrow(
        'fal.ai request failed: bad input',
      );
      expect(() => isDone({ status: 'FAILED' })).toThrow(
        'fal.ai request failed: Unknown error',
      );
    });

    it('runs the BYOK path even when the SDK is unconfigured', async () => {
      const { get, post, service } = createHarness(null);
      post.mockReturnValue(of({ data: { request_id: 'req-1' } }));
      get.mockReturnValue(of({ data: { video: { url: 'https://x/a.mp4' } } }));

      await expect(
        service.generateVideo('fal-ai/kling', {}, 'byok-key'),
      ).resolves.toMatchObject({ url: 'https://x/a.mp4' });
    });
  });
});

describe('FalService request tracking and cancel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('stores the request reference before the output replaces it', async () => {
    const { service } = createHarness();
    const stored: string[] = [];
    falSubscribe.mockImplementation(
      async (_model: string, options: { onEnqueue?: (id: string) => void }) => {
        options.onEnqueue?.('req-1');
        return { data: { images: [{ url: 'https://fal.media/out.png' }] } };
      },
    );

    const result = await service.generateImage(
      'fal-ai/flux/dev',
      { prompt: 'a cat' },
      undefined,
      undefined,
      async (ref) => {
        await Promise.resolve();
        stored.push(`${ref.endpoint}#${ref.requestId}`);
      },
    );

    expect(stored).toEqual(['fal-ai/flux/dev#req-1']);
    expect(result.url).toBe('https://fal.media/out.png');
  });

  it('still returns the output when storing the reference fails', async () => {
    const { loggerService, service } = createHarness();
    falSubscribe.mockImplementation(
      async (_model: string, options: { onEnqueue?: (id: string) => void }) => {
        options.onEnqueue?.('req-1');
        return { data: { video: { url: 'https://fal.media/out.mp4' } } };
      },
    );

    await expect(
      service.generateVideo('fal-ai/kling', {}, undefined, undefined, () => {
        throw new Error('database down');
      }),
    ).resolves.toMatchObject({ url: 'https://fal.media/out.mp4' });
    expect(loggerService.warn).toHaveBeenCalledWith(
      expect.stringContaining('could not store the fal request id'),
      expect.objectContaining({ requestId: 'req-1' }),
    );
  });

  it('does not track a request run on the organization key', async () => {
    const { post, service } = createHarness();
    const onEnqueued = vi.fn();
    post.mockReturnValue(of({ data: { images: [{ url: 'u' }] } }));

    await service.generateImage(
      'fal-ai/flux',
      {},
      'org-key',
      undefined,
      onEnqueued,
    );

    expect(onEnqueued).not.toHaveBeenCalled();
    expect(falSubscribe).not.toHaveBeenCalled();
  });

  it.each([
    [200, 'OK', true],
    [202, 'CANCELLATION_REQUESTED', false],
    [400, 'ALREADY_COMPLETED', false],
  ])(
    'confirms cancellation only for removed queue work (%i)',
    async (status, result, confirmed) => {
      const { put, service } = createHarness();
      put.mockReturnValue(of({ status, data: { status: result } }));
      await expect(
        service.cancelRequest({
          endpoint: 'fal-ai/flux/schnell',
          requestId: 'req-1',
        }),
      ).resolves.toBe(confirmed);
      expect(put).toHaveBeenCalledWith(
        'https://queue.fal.run/fal-ai/flux/requests/req-1/cancel',
        {},
        expect.objectContaining({ headers: { Authorization: 'Key env-key' } }),
      );
    },
  );

  it('does not confirm a cancellation without credentials or a response', async () => {
    const missing = createHarness(null);
    await expect(
      missing.service.cancelRequest({
        endpoint: 'fal-ai/flux',
        requestId: 'r',
      }),
    ).resolves.toBe(false);
    expect(missing.put).not.toHaveBeenCalled();
    const failed = createHarness();
    failed.put.mockImplementation(() => {
      throw new Error('unreachable');
    });
    await expect(
      failed.service.cancelRequest({ endpoint: 'fal-ai/flux', requestId: 'r' }),
    ).resolves.toBe(false);
  });
});

describe('FalService generateVideo when the wait for fal runs out', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /** A subscribe that enqueues a request, then never answers. */
  async function runStuckVideo(
    harness: ReturnType<typeof createHarness>,
  ): Promise<unknown> {
    vi.useFakeTimers();
    try {
      falSubscribe.mockImplementation(
        (_model: string, options: { onEnqueue?: (id: string) => void }) => {
          options.onEnqueue?.('req-1');
          return new Promise(() => {});
        },
      );
      const settled = harness.service
        .generateVideo('fal-ai/happy-wan', {})
        .then(
          (value) => value,
          (error: unknown) => error,
        );
      await vi.advanceTimersByTimeAsync(240_000);
      return await settled;
    } finally {
      vi.useRealTimers();
    }
  }

  it.each(['FAILED', 'CANCELLED', 'CANCELED'])(
    'recognizes terminal status %s after the local deadline',
    async (status) => {
      const harness = createHarness();
      harness.get.mockReturnValue(of({ data: { status } }));
      const result = await runStuckVideo(harness);
      expect(result).toBeInstanceOf(FalRequestFailedError);
      expect(result).toMatchObject({
        endpoint: 'fal-ai/happy-wan',
        requestId: 'req-1',
      });
      expect(harness.put).not.toHaveBeenCalled();
    },
  );

  it.each([422, 499, 500, 504])(
    'recognizes a confirmed render error (%i) after the deadline',
    async (status) => {
      const harness = createHarness();
      harness.get
        .mockReturnValueOnce(of({ data: { status: 'COMPLETED' } }))
        .mockReturnValueOnce(
          throwError(() => ({
            isAxiosError: true,
            response: {
              status,
              data: { detail: 'render failed', error_type: 'request_timeout' },
            },
          })),
        );
      expect(await runStuckVideo(harness)).toBeInstanceOf(
        FalRequestFailedError,
      );
    },
  );

  it('keeps an ambiguous result lookup failure recoverable', async () => {
    const harness = createHarness();
    harness.get
      .mockReturnValueOnce(of({ data: { status: 'COMPLETED' } }))
      .mockReturnValueOnce(
        throwError(() => ({
          isAxiosError: true,
          response: { status: 504, data: { detail: 'gateway timeout' } },
        })),
      );
    const result = await runStuckVideo(harness);
    expect(result).not.toBeInstanceOf(FalRequestFailedError);
    expect((result as Error).message).toContain('timed out after 240000ms');
    expect(harness.put).not.toHaveBeenCalled();
  });

  it('retains the original image payload and key when an override poll times out', async () => {
    const { service, poll, post, get } = createHarness();
    post.mockReturnValue(of({ data: { request_id: 'req-1' } }));
    poll.mockRejectedValue(new PollTimeoutException('too slow', 240_000));
    get
      .mockReturnValueOnce(of({ data: { status: 'COMPLETED', error: null } }))
      .mockReturnValueOnce(
        of({ data: { images: [{ url: 'https://fal.media/late.png' }] } }),
      );
    await expect(
      service.generateImage('fal-ai/flux', {}, 'org-key'),
    ).resolves.toMatchObject({ url: 'https://fal.media/late.png' });
    expect(get).toHaveBeenCalledWith(
      'https://queue.fal.run/fal-ai/flux/requests/req-1/status',
      expect.objectContaining({
        headers: { Authorization: 'Key org-key' },
        timeout: 30000,
      }),
    );
  });

  it('fails the request for good when fal reports it failed', async () => {
    const harness = createHarness();
    harness.get.mockReturnValue(
      of({ data: { error: 'out of memory', status: 'COMPLETED' } }),
    );

    const thrown = await runStuckVideo(harness);

    expect(thrown).toBeInstanceOf(FalRequestFailedError);
    expect((thrown as Error).message).toContain('out of memory');
    expect(harness.put).not.toHaveBeenCalled();
  });

  it('uses the output of a request that finished while we gave up', async () => {
    const harness = createHarness();
    harness.get
      .mockReturnValueOnce(of({ data: { status: 'COMPLETED' } }))
      .mockReturnValueOnce(
        of({ data: { video: { url: 'https://fal.media/late.mp4' } } }),
      );

    await expect(runStuckVideo(harness)).resolves.toMatchObject({
      url: 'https://fal.media/late.mp4',
    });
  });

  it('does not cancel a queued request when only the local wait expired', async () => {
    const harness = createHarness();
    harness.get.mockReturnValue(of({ data: { status: 'IN_QUEUE' } }));
    const thrown = await runStuckVideo(harness);
    expect(thrown).not.toBeInstanceOf(FalRequestFailedError);
    expect((thrown as Error).message).toMatch(/timed out after 240000ms/);
    expect(harness.put).not.toHaveBeenCalled();
  });

  it('keeps the timeout while fal may still finish the request', async () => {
    const harness = createHarness();
    harness.get.mockReturnValue(of({ data: { status: 'IN_PROGRESS' } }));
    harness.put.mockReturnValue(
      of({ data: { status: 'CANCELLATION_REQUESTED' }, status: 202 }),
    );

    const thrown = await runStuckVideo(harness);

    expect(thrown).not.toBeInstanceOf(FalRequestFailedError);
    expect((thrown as Error).message).toMatch(/timed out after 240000ms/);
  });

  it('keeps the timeout when fal cannot be asked', async () => {
    const harness = createHarness();
    harness.get.mockImplementation(() => {
      throw new Error('network down');
    });

    const thrown = await runStuckVideo(harness);

    expect(thrown).not.toBeInstanceOf(FalRequestFailedError);
    expect((thrown as Error).message).toMatch(/timed out after 240000ms/);
  });
});

describe('FalService durable video requests', () => {
  beforeEach(() => vi.clearAllMocks());
  it('returns the accepted reference without waiting or cancelling', async () => {
    const { service, post, get, put } = createHarness();
    post.mockReturnValue(of({ data: { request_id: 'req-1' } }));
    await expect(
      service.submitQueuedMedia(
        'fal-ai/kling-video/v3/pro',
        { prompt: 'test' },
        'org-key',
      ),
    ).resolves.toBe('fal-request:fal-ai/kling-video/v3/pro:req-1');
    expect(post).toHaveBeenCalledWith(
      'https://queue.fal.run/fal-ai/kling-video/v3/pro',
      { prompt: 'test' },
      expect.objectContaining({ headers: { Authorization: 'Key org-key' } }),
    );
    expect(get).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });
  it('returns only the URL of a completed video, whatever size fal reports', async () => {
    const { service, get } = createHarness();
    get
      .mockReturnValueOnce(of({ data: { status: 'COMPLETED' } }))
      .mockReturnValueOnce(
        of({
          data: {
            video: {
              duration: 5,
              height: 1080,
              url: 'https://cdn.example/video.mp4',
              width: 1920,
            },
          },
        }),
      );
    await expect(
      service.readVideoRequest('fal-request:fal-ai/kling-video/v3/pro:req-1'),
    ).resolves.toEqual({
      state: 'completed',
      videoUrl: 'https://cdn.example/video.mp4',
    });
    expect(get).toHaveBeenCalledWith(
      'https://queue.fal.run/fal-ai/kling-video/requests/req-1/status',
      expect.anything(),
    );
  });
  it('keeps processing work pending without cancelling it', async () => {
    const { service, get, put } = createHarness();
    get.mockReturnValue(of({ data: { status: 'IN_PROGRESS' } }));
    await expect(
      service.readVideoRequest('fal-request:fal-ai/wan:req-1'),
    ).resolves.toEqual({ state: 'pending' });
    expect(put).not.toHaveBeenCalled();
  });
});

describe('fal completed result failure proof', () => {
  it.each([422, 499, 500, 504])(
    'recognizes a provider terminal result error (%i)',
    async (status) => {
      const { service, get } = createHarness();
      get
        .mockReturnValueOnce(of({ data: { status: 'COMPLETED' } }))
        .mockReturnValueOnce(
          throwError(() => ({
            isAxiosError: true,
            response: {
              status,
              data: { detail: 'render failed', error_type: 'request_timeout' },
            },
          })),
        );
      await expect(
        service.readVideoRequest('fal-request:fal-ai/wan:req-1'),
      ).resolves.toMatchObject({ state: 'failed' });
    },
  );
  it.each([
    [
      'validation errors',
      [
        {
          loc: ['body', 'end_image_url'],
          msg: 'Value error, Input must be a valid HTTPS URL or a Data URI',
          type: 'value_error',
          input: 'asset-1',
        },
        { loc: ['body', 'duration'], msg: 'Too long', type: 'too_long' },
      ],
      'fal could not render this video: value_error (end_image_url): Value error, Input must be a valid HTTPS URL or a Data URI; too_long (duration): Too long',
    ],
    [
      'a plain message',
      'render failed',
      'fal could not render this video: render failed',
    ],
    [
      'request input echoed in the message',
      [
        {
          msg: 'Cannot load https://cdn.example/a.png?sig=secret for a private prompt',
          type: 'image_load_error',
          input: {
            prompt: 'a private prompt',
            image_url: 'https://cdn.example/a.png?sig=secret',
          },
        },
      ],
      'fal could not render this video: image_load_error: Cannot load [input] for [input]',
    ],
    [
      'a link that is not in the echoed input',
      'Cannot load HTTPS://cdn.example/a.png?sig=secret or data:image/png;base64,AAAA',
      'fal could not render this video: Cannot load [link] or [link]',
    ],
    ['no readable reason', { code: 7 }, 'fal could not render this video'],
    ['an empty reason', [], 'fal could not render this video'],
  ])('reports %s', async (_name, detail, reason) => {
    const { service, get } = createHarness();
    get
      .mockReturnValueOnce(of({ data: { status: 'COMPLETED' } }))
      .mockReturnValueOnce(
        throwError(() => ({
          isAxiosError: true,
          response: { status: 422, data: { detail } },
        })),
      );
    await expect(
      service.readVideoRequest('fal-request:fal-ai/wan:req-1'),
    ).resolves.toEqual({ state: 'failed', reason });
  });
  it('caps a long provider reason', async () => {
    const { service, get } = createHarness();
    get
      .mockReturnValueOnce(of({ data: { status: 'COMPLETED' } }))
      .mockReturnValueOnce(
        throwError(() => ({
          isAxiosError: true,
          response: { status: 422, data: { detail: 'x'.repeat(5000) } },
        })),
      );
    const result = await service.readVideoRequest(
      'fal-request:fal-ai/wan:req-1',
    );
    expect(result.state === 'failed' && result.reason.length).toBe(500);
  });
  it('does not turn a transient result fetch error into provider failure', async () => {
    const { service, get } = createHarness();
    get
      .mockReturnValueOnce(of({ data: { status: 'COMPLETED' } }))
      .mockReturnValueOnce(throwError(() => new Error('connection lost')));
    await expect(
      service.readVideoRequest('fal-request:fal-ai/wan:req-1'),
    ).rejects.toThrow('connection lost');
  });
});

describe('fal transform outputs', () => {
  it.each([
    ['audio', { audio: [{ url: 'https://cdn.example/out' }] }],
    ['image', { image: null, masks: [{ url: 'https://cdn.example/out' }] }],
    ['image', { images: [{ url: 'https://cdn.example/out' }] }],
    ['video', { video: { url: 'https://cdn.example/out' } }],
  ] as const)('extracts %s media', async (kind, data) => {
    const { service, get } = createHarness();
    get
      .mockReturnValueOnce(of({ data: { status: 'COMPLETED' } }))
      .mockReturnValueOnce(of({ data }));
    expect(
      await service.readQueuedMedia(
        'fal-request:fal-ai/sam-3/video:req-1',
        'org-key',
        kind,
      ),
    ).toMatchObject({
      state: 'completed',
      asset: { url: 'https://cdn.example/out' },
    });
  });
});

describe('FalService without account credit', () => {
  const detail =
    'User is locked. Reason: Exhausted balance. Top up your balance at fal.ai/dashboard/billing.';
  const restRefusal = (text = detail) =>
    Object.assign(new Error('Request failed with status code 403'), {
      isAxiosError: true,
      response: { data: { detail: text }, status: 403 },
    });
  const clientRefusal = (text = detail) =>
    Object.assign(new Error('Forbidden'), {
      body: { detail: text },
      name: 'ApiError',
      status: 403,
    });
  const caught = (work: Promise<unknown>) =>
    work.then(
      () => undefined,
      (error: unknown) => error,
    );

  beforeEach(() => vi.clearAllMocks());

  it.each([400, 429, 504])(
    'does not open an outage for ordinary failure %i',
    async (status) => {
      const { service, signals } = createHarness();
      const failure = Object.assign(new Error('request failed'), { status });
      falSubscribe.mockRejectedValueOnce(failure);
      await expect(service.run('fal-ai/music', {})).rejects.toBe(failure);
      expect(signals.size).toBe(0);
    },
  );

  it.each(['image', 'video', 'run', 'queue'] as const)(
    'names the refusal and flags our own account (%s)',
    async (kind) => {
      const { service, post, loggerService, signals } = createHarness();
      falSubscribe.mockRejectedValue(clientRefusal());
      post.mockReturnValue(throwError(() => restRefusal()));

      const error = await caught(
        {
          image: () => service.generateImage('fal-ai/flux', {}),
          queue: () => service.submitQueuedMedia('fal-ai/wan', {}),
          run: () => service.run('fal-ai/music', {}),
          video: () => service.generateVideo('fal-ai/wan', {}),
        }[kind](),
      );

      expect(signals.get('fal')).toBe('refused');
      expect(error).toBeInstanceOf(FalOutOfCreditError);
      expect(error).toMatchObject({
        providerBalance: { failure: 'insufficient-credit', provider: 'fal' },
        status: 502,
      });
      expect(JSON.stringify([error, String(error)])).not.toMatch(
        /billing|locked/i,
      );
      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('out of credit'),
        error,
      );
    },
  );

  it.each(['image', 'queue'])(
    "blames a customer's own key without flagging our account (%s)",
    async (kind) => {
      const { service, post, signals } = createHarness();
      post.mockReturnValue(throwError(() => restRefusal()));

      const error = await caught(
        kind === 'image'
          ? service.generateImage('fal-ai/flux', {}, 'customer-key')
          : service.submitQueuedMedia('fal-ai/wan', {}, 'customer-key'),
      );

      expect(error).toBeInstanceOf(FalOutOfCreditError);
      expect(error).toMatchObject({ providerBalance: undefined, status: 400 });
      expect((error as Error).message).toContain('Your fal account');
      expect(signals.size).toBe(0);
    },
  );

  it('leaves every other 403 as it is', async () => {
    const { service, post } = createHarness();
    const denied = restRefusal('You do not have access to this model.');
    post.mockReturnValue(throwError(() => denied));

    expect(await caught(service.submitQueuedMedia('fal-ai/wan', {}))).toBe(
      denied,
    );
  });

  it('does not call an accepted job refused when a later read is locked', async () => {
    const { service } = createHarness();
    const locked = clientRefusal();
    falSubscribe.mockImplementation(
      async (_model: string, options: { onEnqueue: (id: string) => void }) => {
        options.onEnqueue('req-1');
        throw locked;
      },
    );

    expect(await caught(service.generateVideo('fal-ai/wan', {}))).toBe(locked);
  });
});
