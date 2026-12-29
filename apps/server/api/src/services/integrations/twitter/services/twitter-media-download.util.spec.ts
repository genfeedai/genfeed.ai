import {
  downloadDetectedTwitterMedia,
  downloadTwitterMedia,
} from '@api/services/integrations/twitter/services/twitter-media-download.util';
import { CredentialPlatform } from '@genfeedai/contracts';
import * as mediaSpecs from '@genfeedai/contracts/constants';
import { safeFetch } from '@libs/security/destination-guard';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@libs/security/destination-guard', () => ({ safeFetch: vi.fn() }));

function bodyOf(response: Response): ReadableStream<Uint8Array> {
  if (!response.body) throw new Error('Expected a media response body');
  return response.body;
}

function expectReleased(body: ReadableStream<Uint8Array>) {
  expect(body.locked).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const configuredMediaUrl = 'http://media.internal:9000/ingredients';
const configuredUrl = `${configuredMediaUrl}/images/key?signature=valid`;
const publicOptions = { allowedSchemes: ['http:', 'https:'] };

describe('downloadTwitterMedia', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(safeFetch).mockReset();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it.each([
    'http://public.example/media',
    'https://public.example/media?signature=valid',
  ])('preserves public URL and media bytes for %s', async (url) => {
    const response = new Response(new Uint8Array([1, 2, 3]));
    vi.mocked(safeFetch).mockResolvedValue(response);
    await expect(downloadTwitterMedia(url, 'image/jpeg')).resolves.toEqual(
      Buffer.from([1, 2, 3]),
    );
    expect(safeFetch).toHaveBeenCalledWith(
      url,
      { signal: expect.any(AbortSignal) },
      publicOptions,
    );
    expectReleased(bodyOf(response));
  });

  it('never upgrades raw workflow trust because its URL equals private configured storage', async () => {
    const error = new Error('private destination rejected');
    vi.mocked(safeFetch).mockRejectedValue(error);
    await expect(
      downloadTwitterMedia(configuredUrl, 'image/jpeg', configuredMediaUrl),
    ).rejects.toBe(error);
    expect(safeFetch).toHaveBeenCalledWith(
      configuredUrl,
      { signal: expect.any(AbortSignal) },
      publicOptions,
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it('allows only the exact configured origin for explicit publisher media and pins redirects to it', async () => {
    const response = new Response(new Uint8Array([1]));
    vi.mocked(safeFetch).mockResolvedValue(response);
    await expect(
      downloadTwitterMedia(
        configuredUrl,
        'image/jpeg',
        configuredMediaUrl,
        'publisher',
      ),
    ).resolves.toEqual(Buffer.from([1]));
    expect(safeFetch).toHaveBeenCalledWith(
      configuredUrl,
      { signal: expect.any(AbortSignal) },
      {
        ...publicOptions,
        allowedOrigins: ['http://media.internal:9000'],
        allowPrivateNetwork: true,
      },
    );
    expectReleased(bodyOf(response));
  });

  it.each([
    'http://media.internal:9001/image',
    'http://other.internal:9000/image',
  ])('does not expand trusted publisher admission to %s', async (url) => {
    const error = new Error('private destination rejected');
    vi.mocked(safeFetch).mockRejectedValue(error);
    await expect(
      downloadTwitterMedia(url, 'image/jpeg', configuredMediaUrl, 'publisher'),
    ).rejects.toBe(error);
    expect(safeFetch).toHaveBeenCalledWith(
      url,
      { signal: expect.any(AbortSignal) },
      publicOptions,
    );
  });

  it.each([
    { mediaType: 'image/jpeg', limit: 5 * 1024 * 1024 },
    { mediaType: 'video/mp4', limit: 512 * 1024 * 1024 },
  ] as const)(
    'uses the existing $mediaType platform ceiling without allocating that payload',
    async ({ mediaType, limit }) => {
      const response = new Response(new Uint8Array([1]), {
        headers: { 'content-length': String(limit + 1) },
      });
      const cancel = vi.spyOn(bodyOf(response), 'cancel');
      const getReader = vi.spyOn(bodyOf(response), 'getReader');
      vi.mocked(safeFetch).mockResolvedValue(response);
      await expect(
        downloadTwitterMedia('https://public.example/media', mediaType),
      ).rejects.toThrow(/size limit/);
      expect(getReader).not.toHaveBeenCalled();
      expect(cancel).toHaveBeenCalledTimes(1);
      expectReleased(bodyOf(response));
    },
  );

  it('bounds observed bytes even if Content-Length understates the body', async () => {
    const spec = mediaSpecs.getPlatformMediaSpec(
      CredentialPlatform.TWITTER,
      'image',
    );
    if (!spec) throw new Error('Missing Twitter image spec');
    vi.spyOn(mediaSpecs, 'getPlatformMediaSpec').mockReturnValue({
      ...spec,
      maxFileSizeBytes: 3,
    });
    const cancel = vi.fn().mockRejectedValue(new Error('cleanup failed'));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2]));
        controller.enqueue(new Uint8Array([3, 4]));
      },
      cancel,
    });
    vi.mocked(safeFetch).mockResolvedValue(
      new Response(body, { headers: { 'content-length': '1' } }),
    );
    await expect(
      downloadTwitterMedia('https://public.example/media', 'image/jpeg'),
    ).rejects.toThrow(/size limit/);
    expect(cancel).toHaveBeenCalledTimes(1);
    expectReleased(body);
  });

  it('does not wait for a stuck cancellation or mask an HTTP failure', async () => {
    const body = new ReadableStream<Uint8Array>({
      cancel: () => new Promise(() => {}),
    });
    vi.mocked(safeFetch).mockResolvedValue(new Response(body, { status: 503 }));
    await expect(
      downloadTwitterMedia('https://public.example/media', 'image/jpeg'),
    ).rejects.toThrow('Twitter media download failed');
    expectReleased(body);
  });

  it('rejects a missing response body', async () => {
    vi.mocked(safeFetch).mockResolvedValue(new Response(null));
    await expect(
      downloadTwitterMedia('https://public.example/media', 'video/mp4'),
    ).rejects.toThrow('Twitter media download failed');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('preserves a network error and clears its deadline', async () => {
    const error = new Error('transfer failed');
    vi.mocked(safeFetch).mockRejectedValue(error);
    await expect(
      downloadTwitterMedia('https://public.example/media', 'video/mp4'),
    ).rejects.toBe(error);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('aborts slow headers at 120 seconds and cancels a late response', async () => {
    const pending = deferred<Response>();
    vi.mocked(safeFetch).mockReturnValue(pending.promise);
    const outcome = downloadTwitterMedia(
      'https://public.example/media',
      'video/mp4',
    ).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(await outcome).toMatchObject({
      message: 'Twitter media download timed out',
    });
    expect(vi.mocked(safeFetch).mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    const late = new Response(new Uint8Array([1]));
    const cancel = vi
      .spyOn(bodyOf(late), 'cancel')
      .mockRejectedValue(new Error('cleanup failed'));
    pending.resolve(late);
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledTimes(1);
    expectReleased(bodyOf(late));
  });

  it('keeps one deadline across header arrival and stalled body cleanup', async () => {
    const cancel = vi.fn().mockRejectedValue(new Error('cleanup failed'));
    const body = new ReadableStream<Uint8Array>({ cancel });
    let sendHeaders: () => void = () => undefined;
    const headersArrived = new Promise<void>((resolve) => {
      sendHeaders = resolve;
    });
    vi.mocked(safeFetch).mockImplementation(async () => {
      await headersArrived;
      return new Response(body);
    });
    const outcome = downloadTwitterMedia(
      'https://public.example/media',
      'video/mp4',
    ).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(100_000);
    sendHeaders();
    await vi.advanceTimersByTimeAsync(19_999);
    expect(cancel).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toMatchObject({
      message: 'Twitter media download timed out',
    });
    expect(cancel).toHaveBeenCalledTimes(1);
    expectReleased(body);
  });

  it('preserves body read failure while releasing the reader', async () => {
    const error = new Error('body failed');
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(error);
      },
    });
    vi.mocked(safeFetch).mockResolvedValue(new Response(body));
    await expect(
      downloadTwitterMedia('https://public.example/media', 'image/jpeg'),
    ).rejects.toBe(error);
    expectReleased(body);
  });
});

describe('downloadDetectedTwitterMedia', () => {
  beforeEach(() => {
    vi.mocked(safeFetch).mockReset();
  });

  it.each([
    ['video/mp4', 'https://public.example/media', 'video/mp4'],
    ['image/png', 'https://public.example/media', 'image/png'],
    ['image/jpeg', 'https://public.example/frame.mp4', 'image/jpeg'],
    [
      'application/octet-stream',
      'https://public.example/a.MP4?sig=1',
      'video/mp4',
    ],
    ['application/octet-stream', 'https://public.example/a.jpg', 'image/jpeg'],
  ])('reads %s at %s as %s', async (contentType, url, mediaType) => {
    vi.mocked(safeFetch).mockResolvedValue(
      new Response(new Uint8Array([1]), {
        headers: { 'content-type': contentType },
      }),
    );
    await expect(downloadDetectedTwitterMedia(url)).resolves.toEqual({
      buffer: Buffer.from([1]),
      mediaType,
    });
  });

  it('holds an image to the image limit and lets a video of that size through', async () => {
    const bytes = new Uint8Array(5 * 1024 * 1024 + 1);
    const respondWith = (contentType: string) =>
      vi
        .mocked(safeFetch)
        .mockResolvedValue(
          new Response(bytes, { headers: { 'content-type': contentType } }),
        );

    respondWith('image/jpeg');
    await expect(
      downloadDetectedTwitterMedia('https://public.example/media'),
    ).rejects.toThrow('Twitter media exceeds its size limit');

    respondWith('video/mp4');
    const video = await downloadDetectedTwitterMedia(
      'https://public.example/media',
    );
    expect(video.buffer).toHaveLength(bytes.length);
  });
});
