import { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BeatApiConfirmedFailureError,
  BeatApiService,
  BeatApiSubmissionUncertainError,
} from './beatapi.service';

afterEach(() => vi.unstubAllGlobals());
const url = 'https://media.example.com/video.mp4';
const input = {
  prompt: 'Waves',
  duration: 8,
  aspect_ratio: '16:9',
  resolution: '720p',
};
function service(key = 'twin-test') {
  return new BeatApiService(
    { get: () => key } as unknown as ConfigService,
    new PollUntilService({ log: vi.fn() } as unknown as LoggerService),
  );
}
const envelope = (data: Record<string, unknown>) =>
  Response.json({ data: { id: 'task_1', ...data } });

describe('BeatAPI video generation', () => {
  it('posts the flat video request once, then reads the primary output of the same task', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        envelope({ status: 'queued', poll_after_seconds: 1, output: null }),
      )
      .mockResolvedValueOnce(
        envelope({ status: 'succeeded', output: { url } }),
      );
    vi.stubGlobal('fetch', fetch);
    await expect(
      service().generateVideo(
        'seedance-2',
        input,
        undefined,
        undefined,
        'ingredient-1',
      ),
    ).resolves.toBe(url);
    const [[create, init], [poll, read]] = fetch.mock.calls;
    expect(create).toBe('https://api.beatapi.io/v1/videos/tasks');
    expect(JSON.parse(init.body)).toEqual({ ...input, model: 'seedance-2' });
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer twin-test',
      'Idempotency-Key': expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    expect(poll).toBe('https://api.beatapi.io/v1/tasks/task_1');
    expect(read.headers).toEqual({ Authorization: 'Bearer twin-test' });
  });
  it('waits longer than the 10 minutes in which BeatAPI finishes 9 in 10 Seedance 2 tasks', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(envelope({ status: 'succeeded', output: { url } })),
    );
    await service().generateVideo('seedance-2', input);
    expect(Math.max(...timeout.mock.calls.map(([ms]) => ms))).toBeGreaterThan(
      600_000,
    );
    timeout.mockRestore();
  });
  it('reports the accepted task id before polling and survives a dropped poll', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        envelope({ status: 'queued', poll_after_seconds: 1, output: null }),
      )
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(
        envelope({ status: 'succeeded', output: { url } }),
      );
    vi.stubGlobal('fetch', fetch);
    const onQueued = vi
      .fn()
      .mockRejectedValueOnce(new Error('metadata down'))
      .mockResolvedValue(undefined);
    await expect(
      service().generateVideo(
        'seedance-2',
        input,
        undefined,
        undefined,
        'ingredient-1',
        onQueued,
      ),
    ).resolves.toBe(url);
    // A failed write is repeated on the next poll, then not again.
    expect(onQueued).toHaveBeenCalledTimes(2);
    expect(onQueued).toHaveBeenCalledWith('task_1');
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it('fails before submitting without a platform key', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(
      service('').generateVideo('seedance-2', input),
    ).rejects.toThrow('not configured');
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    Response.json({}, { status: 422 }),
    envelope({ status: 'failed', output: null }),
  ])(
    'classifies an explicit rejection or terminal failure as confirmed',
    async (response) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
      await expect(
        service().generateVideo('seedance-2', input),
      ).rejects.toBeInstanceOf(BeatApiConfirmedFailureError);
    },
  );
  it.each([
    Response.json({}, { status: 408 }),
    Response.json({}, { status: 409 }),
    Response.json({}, { status: 503 }),
    Response.json({ id: 'wrong-envelope' }),
    envelope({
      status: 'succeeded',
      output: { url: 'http://media.example.com/video.mp4' },
    }),
  ])(
    'prevents another billable attempt when submission or output is uncertain',
    async (response) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
      await expect(
        service().generateVideo('seedance-2', input),
      ).rejects.toBeInstanceOf(BeatApiSubmissionUncertainError);
    },
  );
});
