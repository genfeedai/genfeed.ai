import { VoyagerVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/voyager-video-generation-provider.adapter';
import type { DispatchVideoGenerationParams } from '@api/collections/videos/services/video-generation.types';
import { describe, expect, it, vi } from 'vitest';

const params = (
  overrides: Partial<DispatchVideoGenerationParams> = {},
): DispatchVideoGenerationParams => ({
  duration: 5,
  height: 720,
  model: 'voyager/seedance-2-0',
  prompt: 'A sunrise',
  promptParams: { resolution: '720p' },
  width: 1280,
  ...overrides,
});

describe('VoyagerVideoGenerationProviderAdapter', () => {
  it('claims voyager/ models and the voyager provider only', () => {
    const adapter = new VoyagerVideoGenerationProviderAdapter({} as never);
    expect(adapter.supports('voyager/seedance-2-0')).toBe(true);
    expect(adapter.supports('anything', 'voyager')).toBe(true);
    expect(adapter.supports('bytedance/seedance-2.0', 'replicate')).toBe(false);
  });

  it('refuses to run without the org key, before any request', async () => {
    const submitJob = vi.fn();
    const adapter = new VoyagerVideoGenerationProviderAdapter({
      submitJob,
    } as never);

    await expect(adapter.generate(params())).rejects.toThrow(
      'your own Voyager API key',
    );
    expect(submitJob).not.toHaveBeenCalled();
  });

  it('runs text-to-video on the org key and returns the remote output', async () => {
    const submitJob = vi.fn().mockResolvedValue({
      jobId: 'job_1',
      outputUrl: 'https://f.example/o.mp4',
    });
    const adapter = new VoyagerVideoGenerationProviderAdapter({
      submitJob,
    } as never);
    const queued = vi.fn().mockResolvedValue(undefined);

    await expect(
      adapter.generate(
        params({
          apiKeyOverride: 'org-key',
          idempotencyKey: 'gen-1',
          onProviderJobQueued: queued,
        }),
      ),
    ).resolves.toEqual({
      completion: 'remote-output',
      externalId: 'https://f.example/o.mp4',
      provider: 'voyager',
    });

    const [request, options] = submitJob.mock.calls[0];
    expect(request).toEqual({
      input: { duration_seconds: 5, prompt: 'A sunrise', resolution: '720p' },
      model: 'seedance-2-0',
      operation: 'text-to-video',
    });
    expect(options).toMatchObject({
      apiKey: 'org-key',
      idempotencyKey: 'gen-1',
    });
    await options.onQueued('job_1');
    expect(queued).toHaveBeenCalledWith('job_1');
  });

  it('switches to image-to-video when a start image is given', async () => {
    const submitJob = vi.fn().mockResolvedValue({
      jobId: 'job_1',
      outputUrl: 'https://f.example/o.mp4',
    });
    const adapter = new VoyagerVideoGenerationProviderAdapter({
      submitJob,
    } as never);

    await adapter.generate(
      params({
        apiKeyOverride: 'org-key',
        imageUrl: 'https://f.example/i.png',
      }),
    );

    expect(submitJob.mock.calls[0][0]).toMatchObject({
      input: { image: 'https://f.example/i.png' },
      operation: 'image-to-video',
    });
  });

  it('hands a job that outlived the create request to the poll queue by its job id', async () => {
    const submitJob = vi.fn().mockResolvedValue({ jobId: 'job_9' });
    const adapter = new VoyagerVideoGenerationProviderAdapter({
      submitJob,
    } as never);

    await expect(
      adapter.generate(params({ apiKeyOverride: 'org-key' })),
    ).resolves.toEqual({
      completion: 'polling',
      externalId: 'job_9',
      provider: 'voyager',
    });
  });
});
