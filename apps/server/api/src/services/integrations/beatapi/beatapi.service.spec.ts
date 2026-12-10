import { ConfigService } from '@libs/config/config.service';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BeatApiConfirmedFailureError,
  BeatApiService,
  BeatApiSubmissionUncertainError,
} from './beatapi.service';

async function service(key = 'test-key') {
  const module = await Test.createTestingModule({
    providers: [
      BeatApiService,
      { provide: ConfigService, useValue: { get: () => key } },
    ],
  }).compile();
  return module.get(BeatApiService);
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
afterEach(() => vi.unstubAllGlobals());
describe('durable BeatAPI video submission', () => {
  it('returns the accepted task and preserves a stable submission key', async () => {
    const sent: RequestInit[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent.push(init);
      return json({ data: { id: 'task-1', status: 'queued' } });
    });
    await expect(
      (await service()).submitVideo(
        'seedance-2',
        { prompt: 'sunrise' },
        undefined,
        'logical-video',
      ),
    ).resolves.toBe('task-1');
    expect(sent).toHaveLength(1);
    expect(new Headers(sent[0].headers).get('Idempotency-Key')).toMatch(
      /^[a-f0-9]{64}$/,
    );
    expect(JSON.parse(String(sent[0].body))).toEqual({
      model: 'seedance-2',
      prompt: 'sunrise',
    });
  });
  it.each(['queued', 'processing'])('preserves a %s task', async (status) => {
    vi.stubGlobal('fetch', async () =>
      json({ data: { id: 'task-1', status } }),
    );
    await expect((await service()).readVideoRequest('task-1')).resolves.toEqual(
      { state: 'pending' },
    );
  });
  it('retrieves a late completed output', async () => {
    vi.stubGlobal('fetch', async () =>
      json({
        data: {
          id: 'task-1',
          status: 'succeeded',
          output: { url: 'https://cdn.test/output.mp4' },
        },
      }),
    );
    await expect((await service()).readVideoRequest('task-1')).resolves.toEqual(
      { state: 'completed', videoUrl: 'https://cdn.test/output.mp4' },
    );
  });
  it('separates confirmed failure from an interrupted status read', async () => {
    vi.stubGlobal('fetch', async () =>
      json({ data: { id: 'task-1', status: 'failed' } }),
    );
    await expect((await service()).readVideoRequest('task-1')).resolves.toEqual(
      { state: 'failed', reason: 'BeatAPI video generation failed' },
    );
    vi.stubGlobal('fetch', async () => json({}, 503));
    await expect(
      (await service()).readVideoRequest('task-1'),
    ).rejects.toBeInstanceOf(BeatApiSubmissionUncertainError);
  });
  it.each([400, 401, 403, 422, 429])(
    'recognises a definite HTTP %s rejection',
    async (status) => {
      vi.stubGlobal('fetch', async () => json({}, status));
      await expect(
        (await service()).submitVideo('model', {}),
      ).rejects.toBeInstanceOf(BeatApiConfirmedFailureError);
    },
  );
  it('retains uncertainty on an interrupted submission', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('network');
    });
    await expect(
      (await service()).submitVideo('model', {}),
    ).rejects.toBeInstanceOf(BeatApiSubmissionUncertainError);
  });
});
