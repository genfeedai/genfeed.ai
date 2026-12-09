import { ModelCategory } from '@genfeedai/contracts';
import {
  ProviderModelFetchService,
  parseProviderModelFetchJobData,
} from '@workers/scheduling/provider-model-fetch.service';
import { afterEach, describe, expect, it, vi } from 'vitest';

const logger = { log: () => undefined, warn: () => undefined };

function service(
  keys: Record<string, string> = {},
  retiredProviders: string[] = [],
) {
  const prisma = {
    providerRoutingSetting: {
      findUnique: async ({ where }: { where: { provider: string } }) =>
        retiredProviders.includes(where.provider)
          ? { retiredAt: new Date('2026-12-09T00:00:00Z') }
          : null,
    },
  };
  return new ProviderModelFetchService(
    { get: (key: string) => keys[key] } as never,
    logger as never,
    prisma as never,
  );
}

describe('parseProviderModelFetchJobData', () => {
  it('accepts one provider endpoint with its category', () => {
    expect(
      parseProviderModelFetchJobData({
        category: 'video',
        endpoint: 'fal-ai/acme/v2/text-to-video',
        provider: 'fal',
      }),
    ).toEqual({
      category: ModelCategory.VIDEO,
      endpoint: 'fal-ai/acme/v2/text-to-video',
      provider: 'fal',
    });
  });

  it.each([
    [null, 'invalid_provider_model_fetch_job'],
    [
      { category: 'video', endpoint: 'acme/x', provider: 'voyager' },
      'invalid_provider_model_fetch_provider',
    ],
    [
      { category: 'video', endpoint: 'acme/../x', provider: 'fal' },
      'invalid_provider_model_fetch_endpoint',
    ],
    [
      { category: 'poem', endpoint: 'acme/x', provider: 'fal' },
      'invalid_provider_model_fetch_category',
    ],
  ])('refuses %o', (data, code) => {
    expect(() => parseProviderModelFetchJobData(data)).toThrow(code);
  });
});

describe('ProviderModelFetchService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fails with a known code, before any request, when the Replicate key is missing', async () => {
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);

    await expect(
      service().fetchModel({
        category: 'video',
        endpoint: 'acme/brand-new-video',
        provider: 'replicate',
      }),
    ).rejects.toThrow('missing_replicate_credential');
    expect(fetcher.mock.calls).toEqual([]);
  });

  it('reports a provider error by its code, never its response body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () =>
        Response.json({ detail: 'secret detail' }, { status: 404 }),
      ),
    );

    const failure = await service({ REPLICATE_KEY: 'key' })
      .fetchModel({
        category: 'video',
        endpoint: 'acme/brand-new-video',
        provider: 'replicate',
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe('provider_http_404');
  });

  it('refuses a retired provider before any request', async () => {
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);

    await expect(
      service({ REPLICATE_KEY: 'key' }, ['replicate']).fetchModel({
        category: 'video',
        endpoint: 'acme/brand-new-video',
        provider: 'replicate',
      }),
    ).rejects.toThrow('provider_retired');
    expect(fetcher.mock.calls).toEqual([]);
  });
});
