import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  downloadPublicMedia,
  downloadPublicMediaToFile,
} from '@files/services/audio-overlay/media-download';

const deployment = vi.hoisted(() => ({ selfHosted: true }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  isSelfHostedDeployment: () => deployment.selfHosted,
}));

const guardedFetch = vi.hoisted(() => vi.fn());
vi.mock('@libs/security/destination-guard', () => ({
  safeFetch: guardedFetch,
}));

beforeEach(() => {
  vi.clearAllMocks();
  deployment.selfHosted = true;
});

describe('downloadPublicMedia', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    deployment.selfHosted = true;
  });
  it('downloads through the existing public destination guard', async () => {
    guardedFetch.mockResolvedValue(new Response('audio'));
    await expect(
      downloadPublicMedia('https://cdn.example.com/audio.wav', 10),
    ).resolves.toEqual(Buffer.from('audio'));
    expect(guardedFetch).toHaveBeenCalledWith(
      'https://cdn.example.com/audio.wav',
      { signal: expect.any(AbortSignal) },
      {},
    );
  });
  it('rejects oversized streamed bodies without trusting content length', async () => {
    guardedFetch.mockResolvedValue(
      new Response('oversized', { headers: { 'content-length': '1' } }),
    );
    await expect(
      downloadPublicMedia('https://cdn.example.com/audio.wav', 2),
    ).rejects.toThrow('size limit');
  });
  it('propagates destination guard rejection without an alternate fetch path', async () => {
    guardedFetch.mockRejectedValue(new Error('Destination blocked'));
    await expect(
      downloadPublicMedia('http://127.0.0.1/private', 10),
    ).rejects.toThrow('Destination blocked');
    expect(guardedFetch).toHaveBeenCalledTimes(1);
  });

  it('cancels unread failed responses without replacing the download error', async () => {
    const body = new ReadableStream<Uint8Array>();
    const cancel = vi
      .spyOn(body, 'cancel')
      .mockRejectedValue(new Error('cancel failed'));
    guardedFetch.mockResolvedValue(new Response(body, { status: 503 }));

    await expect(
      downloadPublicMedia('https://cdn.example.com/audio.wav', 10),
    ).rejects.toThrow('Media download failed');

    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it('preserves a read failure and releases the reader when cancellation rejects', async () => {
    const transferError = new Error('transfer interrupted');
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(transferError);
      },
    });
    const response = new Response(body);
    const reader = body.getReader();
    vi.spyOn(body, 'getReader').mockReturnValue(reader);
    const cancel = vi
      .spyOn(reader, 'cancel')
      .mockRejectedValue(new Error('secondary cancel failure'));
    const release = vi.spyOn(reader, 'releaseLock');
    guardedFetch.mockResolvedValue(response);

    await expect(
      downloadPublicMedia('https://cdn.example.com/audio.wav', 10),
    ).rejects.toBe(transferError);

    expect(cancel).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it('preserves the size limit error and releases an incomplete reader', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
      },
    });
    const response = new Response(body);
    const reader = body.getReader();
    vi.spyOn(body, 'getReader').mockReturnValue(reader);
    const cancel = vi
      .spyOn(reader, 'cancel')
      .mockRejectedValue(new Error('secondary cancel failure'));
    const release = vi.spyOn(reader, 'releaseLock');
    guardedFetch.mockResolvedValue(response);

    await expect(
      downloadPublicMedia('https://cdn.example.com/audio.wav', 2),
    ).rejects.toThrow('Media download exceeds size limit');

    expect(cancel).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it('releases completed readers without cancelling a successful download', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('audio'));
        controller.close();
      },
    });
    const response = new Response(body);
    const reader = body.getReader();
    vi.spyOn(body, 'getReader').mockReturnValue(reader);
    const cancel = vi
      .spyOn(reader, 'cancel')
      .mockRejectedValue(new Error('completed body cannot cancel'));
    const release = vi.spyOn(reader, 'releaseLock');
    guardedFetch.mockResolvedValue(response);

    await expect(
      downloadPublicMedia('https://cdn.example.com/audio.wav', 10),
    ).resolves.toEqual(Buffer.from('audio'));

    expect(cancel).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it('retains the download error for responses without a body', async () => {
    guardedFetch.mockResolvedValue(new Response(null, { status: 204 }));

    await expect(
      downloadPublicMedia('https://cdn.example.com/audio.wav', 10),
    ).rejects.toThrow('Media download failed');
  });

  it('does not wait for a failed response cancellation to settle', async () => {
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const body = new ReadableStream<Uint8Array>({ cancel });
    guardedFetch.mockResolvedValue(new Response(body, { status: 503 }));

    await expect(
      downloadPublicMedia('https://cdn.example.com/audio.wav', 10),
    ).rejects.toThrow('Media download failed');
    expect(cancel).toHaveBeenCalledOnce();
  }, 500);
});

describe('configured private storage downloads', () => {
  const config = {
    get: (key: string) =>
      key === 'GENFEEDAI_CDN_URL'
        ? 'http://minio:9000/bucket'
        : 'http://files:3012',
  };
  it('permits only the exact configured storage origin and pins redirects to it', async () => {
    guardedFetch.mockResolvedValue(new Response('audio'));
    await downloadPublicMedia(
      'http://minio:9000/bucket/audio.wav',
      10,
      config as never,
    );
    expect(guardedFetch).toHaveBeenLastCalledWith(
      'http://minio:9000/bucket/audio.wav',
      expect.any(Object),
      { allowedOrigins: ['http://minio:9000'], allowPrivateNetwork: true },
    );
  });
  it.each([
    'http://minio:9001/private',
    'http://169.254.169.254/latest/meta-data',
    'http://minio.attacker.test:9000/audio',
  ])(
    'keeps arbitrary destination %s under the public-only policy',
    async (url) => {
      guardedFetch.mockResolvedValue(new Response('audio'));
      await downloadPublicMedia(url, 10, config as never);
      expect(guardedFetch).toHaveBeenLastCalledWith(
        url,
        expect.any(Object),
        {},
      );
    },
  );
  it('resolves local media paths using only the configured files host', async () => {
    guardedFetch.mockResolvedValue(new Response('audio'));
    await downloadPublicMedia(
      '/local/ingredients/audios/speech.wav',
      10,
      config as never,
    );
    expect(guardedFetch).toHaveBeenLastCalledWith(
      'http://files:3012/local/ingredients/audios/speech.wav',
      expect.any(Object),
      { allowedOrigins: ['http://files:3012'], allowPrivateNetwork: true },
    );
  });
  it('never allows the Cloud files service as a private download source', async () => {
    deployment.selfHosted = false;
    await expect(
      downloadPublicMedia(
        'http://files:3012/v1/files/download/audios/other-tenant.wav',
        10,
        config as never,
      ),
    ).rejects.toThrow('files service');
    expect(guardedFetch).not.toHaveBeenCalled();
  });
});

describe('downloadPublicMediaToFile', () => {
  it('streams downloaded media directly to disk and enforces the byte cap with cleanup', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'media-download-'));
    try {
      const okFile = path.join(dir, 'ok.mp4');
      guardedFetch.mockResolvedValueOnce(new Response('video-bytes'));

      await downloadPublicMediaToFile(
        'https://cdn.example.com/video.mp4',
        okFile,
        64,
      );
      expect(await fs.readFile(okFile, 'utf8')).toBe('video-bytes');

      const overflowFile = path.join(dir, 'overflow.mp4');
      guardedFetch.mockResolvedValueOnce(
        new Response('0123456789abcdef', {
          headers: { 'content-length': '4' },
        }),
      );

      await expect(
        downloadPublicMediaToFile(
          'https://cdn.example.com/large.mp4',
          overflowFile,
          8,
        ),
      ).rejects.toThrow('size limit');
      await expect(fs.stat(overflowFile)).rejects.toThrow();
    } finally {
      await fs.rm(dir, { force: true, recursive: true });
    }
  });
});
