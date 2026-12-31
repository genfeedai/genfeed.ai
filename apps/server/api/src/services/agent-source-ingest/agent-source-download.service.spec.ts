import { Readable } from 'node:stream';
import { AgentSourceDownloadService } from '@api/services/agent-source-ingest/agent-source-download.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { YOUTUBE_DOWNLOAD_REFUSAL } from '@genfeedai/contracts/interfaces';

const security = vi.hoisted(() => ({
  safeFetch: vi.fn(),
  resolveSafeDestination: vi.fn(),
}));
vi.mock('@libs/security/destination-guard', () => security);

describe('AgentSourceDownloadService', () => {
  const files = { uploadStreamToS3: vi.fn(), extractMetadataFromUrl: vi.fn() };
  const service = new AgentSourceDownloadService(
    files as unknown as FilesClientService,
  );
  beforeEach(() => {
    vi.resetAllMocks();
    security.resolveSafeDestination.mockImplementation(async (url: string) => ({
      url: new URL(url),
    }));
    security.safeFetch.mockResolvedValue(
      new Response('image bytes', {
        headers: { 'content-type': 'image/jpeg' },
      }),
    );
    files.uploadStreamToS3.mockImplementation(
      async (_id: string, _type: string, source: { data: Readable }) => {
        for await (const _chunk of source.data) {
          /* consume the guarded source */
        }
        return {
          publicUrl: 'https://cdn.example/source',
          s3Key: 'ingredients/images/source',
          width: 320,
          height: 240,
          size: 11,
        };
      },
    );
    files.extractMetadataFromUrl.mockResolvedValue({
      width: 1920,
      height: 1080,
      duration: 12,
      size: 900,
      hasAudio: true,
    });
  });

  it('uses guarded fetch then multipart upload and keeps returned dimensions', async () => {
    const result = await service.download(
      'https://media.example/photo.jpg',
      'source-1',
      'image',
    );
    expect(security.safeFetch).toHaveBeenCalledWith(
      'https://media.example/photo.jpg',
      { signal: expect.any(AbortSignal) },
    );
    expect(files.uploadStreamToS3).toHaveBeenCalledWith(
      'source-1',
      'images',
      expect.objectContaining({
        data: expect.any(Readable),
        contentType: 'image/jpeg',
      }),
    );
    expect(result).toMatchObject({ kind: 'image', width: 320, height: 240 });
  });

  afterEach(() => vi.useRealTimers());

  it('keeps a valid body streaming after the headers deadline has elapsed', async () => {
    vi.useFakeTimers();
    let sendBody: () => void = () => undefined;
    const response = new Response(
      new ReadableStream({
        start(controller) {
          sendBody = () => {
            controller.enqueue(new Uint8Array([1]));
            controller.close();
          };
        },
      }),
      { headers: { 'content-type': 'video/mp4' } },
    );
    security.safeFetch.mockResolvedValue(response);
    const result = service.download(
      'https://media.example/video.mp4',
      'source-1',
      'video',
    );
    const completed = expect(result).resolves.toMatchObject({ kind: 'video' });
    await vi.advanceTimersByTimeAsync(61_000);
    expect(security.safeFetch.mock.calls[0]?.[1].signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(3_000);
    sendBody();
    await completed;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels a stalled body at its separate five-minute deadline', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    security.safeFetch.mockResolvedValue(
      new Response(new ReadableStream({ cancel }), {
        headers: { 'content-type': 'video/mp4' },
      }),
    );
    const result = service.download(
      'https://media.example/video.mp4',
      'source-1',
      'video',
    );
    const rejected = expect(result).rejects.toThrow(
      'five-minute transfer limit',
    );
    await vi.advanceTimersByTimeAsync(300_000);
    await rejected;
    expect(cancel).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('still aborts an endpoint that never returns headers after sixty seconds', async () => {
    vi.useFakeTimers();
    security.safeFetch.mockImplementation(
      (_url: string, options: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener(
            'abort',
            () => reject(options.signal.reason),
            { once: true },
          );
        }),
    );
    const result = service.download(
      'https://media.example/video.mp4',
      'source-1',
      'video',
    );
    const rejected = expect(result).rejects.toThrow(
      'response headers timed out',
    );
    await vi.advanceTimersByTimeAsync(60_000);
    await rejected;
    expect(files.uploadStreamToS3).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('propagates destination rejection without a fallback fetch/upload', async () => {
    security.safeFetch.mockRejectedValue(
      new Error('private destination blocked'),
    );
    await expect(
      service.download('http://127.0.0.1/source', 'source-1', 'image'),
    ).rejects.toThrow('private destination blocked');
    expect(files.uploadStreamToS3).not.toHaveBeenCalled();
  });

  it('rejects HTML and a mismatched requested media kind before storage', async () => {
    security.safeFetch.mockResolvedValueOnce(
      new Response('<html>page</html>', {
        headers: { 'content-type': 'text/html' },
      }),
    );
    await expect(
      service.download('https://media.example/page', 'source-1', undefined),
    ).rejects.toThrow('supported media');
    await expect(
      service.download('https://media.example/photo.jpg', 'source-1', 'video'),
    ).rejects.toThrow('selected kind');
    expect(files.uploadStreamToS3).not.toHaveBeenCalled();
  });

  it('rejects an oversized declared source before uploading', async () => {
    security.safeFetch.mockResolvedValue(
      new Response('bytes', {
        headers: {
          'content-type': 'video/mp4',
          'content-length': String(201 * 1024 * 1024),
        },
      }),
    );
    await expect(
      service.download(
        'https://media.example/video.mp4',
        'source-1',
        undefined,
      ),
    ).rejects.toThrow('200 MB');
    expect(files.uploadStreamToS3).not.toHaveBeenCalled();
  });

  it('enforces the byte limit when content-length is absent', async () => {
    let chunks = 0;
    const chunk = new Uint8Array(1024 * 1024);
    security.safeFetch.mockResolvedValue(
      new Response(
        new ReadableStream({
          pull(controller) {
            if (chunks++ < 201) controller.enqueue(chunk);
            else controller.close();
          },
        }),
        { headers: { 'content-type': 'video/mp4' } },
      ),
    );
    await expect(
      service.download(
        'https://media.example/video.mp4',
        'source-1',
        undefined,
      ),
    ).rejects.toThrow('200 MB');
  });

  it.each([
    'https://www.youtube.com/watch?v=abcdefghijk',
    'https://youtu.be/abcdefghijk',
    'https://www.youtube.com/shorts/abcdefghijk',
    'https://rr1---sn-test.googlevideo.com/videoplayback?id=1',
  ])('refuses to normalize or download %s', async (url) => {
    await expect(service.normalizeUrl(url)).rejects.toThrow(
      YOUTUBE_DOWNLOAD_REFUSAL,
    );
    await expect(service.download(url, 'source-1', 'video')).rejects.toThrow(
      YOUTUBE_DOWNLOAD_REFUSAL,
    );
    expect(security.safeFetch).not.toHaveBeenCalled();
    expect(files.uploadStreamToS3).not.toHaveBeenCalled();
  });
});
