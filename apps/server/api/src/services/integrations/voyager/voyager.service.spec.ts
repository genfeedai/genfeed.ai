import type { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoyagerService } from './voyager.service';

afterEach(() => vi.unstubAllGlobals());

const OUTPUT = 'https://files.voyager.example/out.mp4';

function jobBody(
  status: string,
  extra: Record<string, unknown> = {},
): Response {
  return new Response(
    JSON.stringify({
      id: 'job_1',
      outputs: status === 'succeeded' ? [{ url: OUTPUT }] : [],
      status,
      ...extra,
    }),
  );
}

function fixture() {
  const polling = {
    poll: vi.fn().mockImplementation(async (read, done) => {
      for (let attempt = 0; attempt < 5; attempt++) {
        const value = await read();
        if (done(value)) return { value };
      }
      throw new Error('not terminal');
    }),
  };
  return new VoyagerService(polling as unknown as PollUntilService);
}

const request = {
  input: { prompt: 'A sunrise' },
  model: 'seedance-2-0',
  operation: 'text-to-video',
};

describe('VoyagerService', () => {
  it('sends the org key, an idempotency key and Prefer wait on create', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(jobBody('succeeded'));
    vi.stubGlobal('fetch', fetch);
    const started = vi.fn();
    const queued = vi.fn();

    await expect(
      fixture().runJob(request, {
        apiKey: 'org-key',
        idempotencyKey: 'gen-1',
        onQueued: queued,
        onSubmissionStarted: started,
      }),
    ).resolves.toEqual({ jobId: 'job_1', outputUrl: OUTPUT });

    expect(started).toHaveBeenCalledOnce();
    expect(queued).toHaveBeenCalledWith('job_1');
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.voyager.so/v1/jobs');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer org-key',
      'Idempotency-Key': 'gen-1',
      Prefer: 'wait=60',
    });
    expect(JSON.parse(init.body)).toEqual({
      input: { prompt: 'A sunrise' },
      model: 'seedance-2-0',
      operation: 'text-to-video',
    });
  });

  it('long-polls a queued job until it succeeds, without a second create', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(jobBody('queued'))
      .mockResolvedValueOnce(jobBody('running'))
      .mockResolvedValueOnce(jobBody('succeeded'));
    vi.stubGlobal('fetch', fetch);

    await expect(
      fixture().runJob(request, { apiKey: 'org-key' }),
    ).resolves.toMatchObject({ outputUrl: OUTPUT });

    expect(fetch.mock.calls.map(([, init]) => init.method ?? 'GET')).toEqual([
      'POST',
      'GET',
      'GET',
    ]);
    expect(fetch.mock.calls[1][0]).toBe(
      'https://api.voyager.so/v1/jobs/job_1?wait=25',
    );
  });

  it('keeps waiting through a transient read failure instead of losing the job', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(jobBody('queued'))
      .mockResolvedValueOnce(new Response('{}', { status: 503 }))
      .mockResolvedValueOnce(jobBody('succeeded'));
    vi.stubGlobal('fetch', fetch);

    await expect(
      fixture().runJob(request, { apiKey: 'org-key' }),
    ).resolves.toMatchObject({ outputUrl: OUTPUT });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('refuses a content_policy failure as a client error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        jobBody('failed', {
          error: { code: 'content_policy', message: 'declined' },
        }),
      ),
    );

    await expect(
      fixture().runJob(request, { apiKey: 'org-key' }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('reports a rejected key without echoing it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(new Response('{}', { status: 401 })),
    );

    await expect(
      fixture().runJob(request, { apiKey: 'secret-org-key' }),
    ).rejects.toThrow('Voyager rejected the organization API key');
  });

  it('rejects an output that is not https', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'job_1',
            outputs: [{ url: 'http://files.voyager.example/out.mp4' }],
            status: 'succeeded',
          }),
        ),
      ),
    );

    await expect(
      fixture().runJob(request, { apiKey: 'org-key' }),
    ).rejects.toThrow('no https output URL');
  });
});

describe('VoyagerService.listAvailableModelIds', () => {
  const page = (body: Record<string, unknown>) =>
    new Response(JSON.stringify(body));

  it('follows the cursor and keeps only the models the key can run', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        page({
          data: [
            { available: true, id: 'seedance-2.0' },
            { available: false, id: 'veo-3.1' },
          ],
          has_more: true,
          next_cursor: 'c2',
        }),
      )
      .mockResolvedValueOnce(
        page({ data: [{ available: true, id: 'kling-3.0' }], has_more: false }),
      );
    vi.stubGlobal('fetch', fetch);

    await expect(fixture().listAvailableModelIds('org-key')).resolves.toEqual([
      'seedance-2.0',
      'kling-3.0',
    ]);
    expect(fetch.mock.calls[1][0]).toContain('cursor=c2');
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer org-key');
  });

  it('throws on a rejected key instead of returning an empty list', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 'unauthorized' } }), {
          status: 401,
        }),
      ),
    );

    await expect(fixture().listAvailableModelIds('bad')).rejects.toThrow(
      'Voyager rejected the organization API key',
    );
  });
});
