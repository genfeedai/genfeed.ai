import { asConfigService } from '@libs/config/config.mock';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FliqService } from './fliq.service';

afterEach(() => vi.unstubAllGlobals());

function fixture(key = 'test-key') {
  const config = { get: vi.fn().mockReturnValue(key) };
  return new FliqService(asConfigService(config));
}

const json = (body: unknown) => new Response(JSON.stringify(body));

describe('Fliq video integration', () => {
  it('returns the accepted id before retrieving its completed output', async () => {
    const responses = [
      json({ id: 'task-1' }),
      json({
        id: 'task-1',
        status: 'succeeded',
        content: { video_url: 'https://cdn.example.com/video.mp4' },
      }),
    ];
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      requests.push(url);
      return responses.shift();
    });
    const service = fixture();
    await expect(
      service.submitVideo('model', { prompt: 'A sunrise' }),
    ).resolves.toBe('task-1');
    expect(requests).toEqual([
      'https://api.letsfliq.com/api/v3/contents/generations/tasks',
    ]);
    await expect(service.readVideoRequest('task-1')).resolves.toEqual({
      state: 'completed',
      videoUrl: 'https://cdn.example.com/video.mp4',
    });
  });
  it.each(['failed', 'cancelled', 'expired'])(
    'returns a terminal %s outcome',
    async (status) => {
      vi.stubGlobal('fetch', async () => json({ id: 'task-1', status }));
      await expect(fixture().readVideoRequest('task-1')).resolves.toEqual({
        state: 'failed',
        reason: `Fliq generation ${status}`,
      });
    },
  );
  it('keeps a still-running request pending', async () => {
    vi.stubGlobal('fetch', async () =>
      json({ id: 'task-1', status: 'running' }),
    );
    await expect(fixture().readVideoRequest('task-1')).resolves.toEqual({
      state: 'pending',
    });
  });
  it('refuses submission without a configured key', async () => {
    await expect(fixture('').submitVideo('model', {})).rejects.toThrow(
      'not configured',
    );
  });
  it('does not convert a transport failure into a confirmed provider failure', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('connection lost');
    });
    await expect(fixture().readVideoRequest('task-1')).rejects.toThrow(
      'connection lost',
    );
  });
});

describe('Fliq image integration', () => {
  it('posts the size and returns the image link from the response', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        json({ data: [{ url: 'https://cdn.example.com/image.png' }] }),
      );
    vi.stubGlobal('fetch', fetch);
    const started = vi.fn();

    await expect(
      fixture().generateImage(
        'dola-seedream-5-5-261028',
        { prompt: 'A sunrise', size: '2736x1536' },
        started,
      ),
    ).resolves.toBe('https://cdn.example.com/image.png');

    expect(started).toHaveBeenCalledOnce();
    const [url, request] = fetch.mock.calls[0];
    expect(url).toBe('https://api.letsfliq.com/api/v3/images/generations');
    expect(request.headers.Authorization).toBe('Bearer test-key');
    expect(JSON.parse(request.body)).toEqual({
      model: 'dola-seedream-5-5-261028',
      prompt: 'A sunrise',
      response_format: 'url',
      size: '2736x1536',
    });
  });

  it('does not submit without a configured platform key', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    await expect(
      fixture('').generateImage('model', { prompt: 'A sunrise' }),
    ).rejects.toThrow('Fliq is not configured');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects a request the provider refused', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(new Response('{}', { status: 429 })),
    );

    await expect(
      fixture().generateImage('model', { prompt: 'A sunrise' }),
    ).rejects.toThrow('Fliq image generation returned 429');
  });

  it.each([
    ['an http link', { data: [{ url: 'http://cdn.example.com/a.png' }] }],
    ['inline data only', { data: [{ b64_json: 'AAAA' }] }],
  ])('rejects a response with %s', async (_label, body) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json(body)));

    await expect(
      fixture().generateImage('model', { prompt: 'A sunrise' }),
    ).rejects.toThrow('invalid output URL');
  });
});
