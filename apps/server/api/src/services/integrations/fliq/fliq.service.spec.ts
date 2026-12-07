import type { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
import type { ConfigService } from '@libs/config/config.service';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FliqService } from './fliq.service';

afterEach(() => vi.unstubAllGlobals());

function fixture(key = 'test-key') {
  const config = { get: vi.fn().mockReturnValue(key) };
  const polling = {
    poll: vi.fn().mockImplementation(async (fetchTask, done) => {
      const value = await fetchTask();
      if (!done(value)) throw new Error('not terminal');
      return { value };
    }),
  };
  return new FliqService(
    config as unknown as ConfigService,
    polling as unknown as PollUntilService,
  );
}

const json = (body: unknown) => new Response(JSON.stringify(body));

describe('Fliq video integration', () => {
  it('submits once and returns the finished task video link', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ id: 'task-1' }))
      .mockResolvedValueOnce(
        json({
          content: { video_url: 'https://cdn.example.com/video.mp4' },
          id: 'task-1',
          status: 'succeeded',
        }),
      );
    vi.stubGlobal('fetch', fetch);
    const started = vi.fn();

    await expect(
      fixture().generateVideo(
        'dreamina-seedance-2-0-fast-260128',
        { duration: 5, prompt: 'A sunrise', ratio: '16:9', resolution: '720p' },
        started,
      ),
    ).resolves.toBe('https://cdn.example.com/video.mp4');

    expect(started).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(2);
    const [submitUrl, submit] = fetch.mock.calls[0];
    expect(submitUrl).toBe(
      'https://api.letsfliq.com/api/v3/contents/generations/tasks',
    );
    expect(submit.headers.Authorization).toBe('Bearer test-key');
    expect(JSON.parse(submit.body)).toEqual({
      content: [{ text: 'A sunrise', type: 'text' }],
      duration: 5,
      model: 'dreamina-seedance-2-0-fast-260128',
      ratio: '16:9',
      resolution: '720p',
    });
    expect(fetch.mock.calls[1][0]).toBe(
      'https://api.letsfliq.com/api/v3/contents/generations/tasks/task-1',
    );
  });

  it('does not submit without a configured platform key', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    await expect(
      fixture('').generateVideo('model', { prompt: 'A sunrise' }),
    ).rejects.toThrow('not configured');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['failed', 'cancelled', 'expired'])(
    'fails a task that ended as %s',
    async (status) => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(json({ id: 'task-1' }))
          .mockResolvedValueOnce(json({ id: 'task-1', status })),
      );

      await expect(
        fixture().generateVideo('model', { prompt: 'A sunrise' }),
      ).rejects.toThrow(`Fliq generation ${status}`);
    },
  );

  it('rejects a submission the provider refused', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(new Response('{}', { status: 403 })),
    );

    await expect(
      fixture().generateVideo('model', { prompt: 'A sunrise' }),
    ).rejects.toThrow('Fliq submission returned 403');
  });

  it('rejects an output that is not an https link', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(json({ id: 'task-1' }))
        .mockResolvedValueOnce(
          json({
            content: { video_url: 'http://cdn.example.com/video.mp4' },
            status: 'succeeded',
          }),
        ),
    );

    await expect(
      fixture().generateVideo('model', { prompt: 'A sunrise' }),
    ).rejects.toThrow('invalid output URL');
  });
});
