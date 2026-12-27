import { CreateMusicDto } from '@api/collections/musics/dto/create-music.dto';
import { MusicGenerationProviderRegistryService } from '@api/collections/musics/services/music-generation-provider-registry.service';
import { FalMusicGenerationProviderAdapter } from '@api/collections/musics/services/providers/fal-music-generation-provider.adapter';
import { ReplicateMusicGenerationProviderAdapter } from '@api/collections/musics/services/providers/replicate-music-generation-provider.adapter';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import {
  ReplicateProviderError,
  ReplicateSubmissionRefusedError,
} from '@api/services/integrations/replicate/errors/replicate-provider.error';
import {
  AgentFailureReason,
  ModelCategory,
  ModelProvider,
} from '@genfeedai/contracts';
import { asPrismaService } from '@libs/prisma/prisma.mock';

describe('MusicGenerationProviderRegistryService', () => {
  const buildRequest = () => ({
    createMusicDto: Object.assign(new CreateMusicDto(), { text: 'music' }),
    duration: 10,
    model: 'meta/musicgen',
    modelCategory: ModelCategory.MUSIC,
    modelEndpoint: 'meta/musicgen',
    modelProvider: ModelProvider.REPLICATE,
    outputs: 1,
    prompt: 'music',
    seed: -1,
  });

  const buildAdapter = (
    provider: 'fal' | 'mureka' | 'replicate',
    supportsResult = false,
  ) => ({
    generate: vi.fn(),
    provider,
    supports: vi.fn().mockReturnValue(supportsResult),
  });

  const buildRegistry = (overrides: {
    falAdapter?: ReturnType<typeof buildAdapter>;
    murekaAdapter?: ReturnType<typeof buildAdapter>;
    replicateAdapter?: ReturnType<typeof buildAdapter>;
  }) => {
    const falAdapter = overrides.falAdapter ?? buildAdapter('fal');
    const murekaAdapter = overrides.murekaAdapter ?? buildAdapter('mureka');
    const replicateAdapter =
      overrides.replicateAdapter ?? buildAdapter('replicate');
    const registry = new MusicGenerationProviderRegistryService(
      falAdapter as never,
      murekaAdapter as never,
      replicateAdapter as never,
      asPrismaService({}),
    );
    return { falAdapter, murekaAdapter, registry, replicateAdapter };
  };

  it('delegates supports() to the registered adapter', () => {
    const replicateAdapter = buildAdapter('replicate', true);
    const { registry } = buildRegistry({ replicateAdapter });

    expect(registry.supports('meta/musicgen', ModelProvider.REPLICATE)).toBe(
      true,
    );
    expect(replicateAdapter.supports).toHaveBeenCalledWith(
      'meta/musicgen',
      ModelProvider.REPLICATE,
    );
  });

  it('runs the supporting adapter preflight and tolerates adapters without one', () => {
    const murekaAdapter = Object.assign(buildAdapter('mureka', true), {
      assertSupported: vi.fn(),
    });
    const { registry } = buildRegistry({ murekaAdapter });
    const preflight = {
      instrumental: false,
      modelEndpoint: 'mureka/v9',
      prompt: 'music',
    };

    registry.assertSupported('mureka/v9', ModelProvider.MUREKA, preflight);
    expect(murekaAdapter.assertSupported).toHaveBeenCalledWith(preflight);

    const replicateOnly = buildRegistry({
      replicateAdapter: buildAdapter('replicate', true),
    });
    expect(() =>
      replicateOnly.registry.assertSupported(
        'meta/musicgen',
        ModelProvider.REPLICATE,
        preflight,
      ),
    ).not.toThrow();
  });

  it('dispatches generate() to the adapter that supports the model', async () => {
    const replicateAdapter = buildAdapter('replicate', true);
    replicateAdapter.generate.mockResolvedValue({ externalId: 'generation-1' });
    const { registry } = buildRegistry({ replicateAdapter });

    const result = await registry.generate(buildRequest());

    expect(replicateAdapter.generate).toHaveBeenCalledWith(buildRequest());
    expect(result).toEqual({ externalId: 'generation-1' });
  });

  it('dispatches generate() to the fal adapter when it supports the model', async () => {
    const falAdapter = buildAdapter('fal', true);
    falAdapter.generate.mockResolvedValue({
      externalId: 'gen-1',
      outputUrl: 'https://cdn.example.com/track.mp3',
    });
    const replicateAdapter = buildAdapter('replicate', false);
    const { registry } = buildRegistry({ falAdapter, replicateAdapter });

    const result = await registry.generate(buildRequest() as never);

    expect(falAdapter.generate).toHaveBeenCalled();
    expect(replicateAdapter.generate).not.toHaveBeenCalled();
    expect(result).toEqual({
      externalId: 'gen-1',
      outputUrl: 'https://cdn.example.com/track.mp3',
    });
  });

  it('dispatches generate() to the Mureka adapter when it supports the model', async () => {
    const murekaAdapter = buildAdapter('mureka', true);
    murekaAdapter.generate.mockResolvedValue({
      externalId: 'task-1',
      outputUrl: 'https://cdn.example.com/song.mp3',
    });
    const { registry } = buildRegistry({ murekaAdapter });

    const result = await registry.generate(buildRequest());

    expect(murekaAdapter.generate).toHaveBeenCalled();
    expect(result).toEqual({
      externalId: 'task-1',
      outputUrl: 'https://cdn.example.com/song.mp3',
    });
  });

  it('resolves the provider name for the adapter that supports the model', () => {
    const replicateAdapter = buildAdapter('replicate', true);
    const { registry } = buildRegistry({ replicateAdapter });

    expect(registry.providerFor('meta/musicgen', ModelProvider.REPLICATE)).toBe(
      'replicate',
    );
  });

  it('returns null from providerFor when no adapter supports the model', () => {
    const { registry } = buildRegistry({});

    expect(registry.providerFor('unknown/model')).toBeNull();
  });

  it('throws when no adapter supports the resolved model', async () => {
    const { registry } = buildRegistry({});

    await expect(registry.generate(buildRequest())).rejects.toThrow(
      'No music generation provider adapter for model: meta/musicgen',
    );
  });
});

describe('Lyria provider offers', () => {
  const model = 'fal-ai/lyria3/pro';
  const remote = 'google/lyria-3-pro';
  function setup(first = 'replicate') {
    const makeRoute = (provider: string) => {
      const key = provider === 'replicate' ? remote : model;
      return {
        provider,
        offerId: provider,
        endpoint: key,
        executionModelKey: key,
        schemaFamily: null,
        rateVersion: 'reviewed',
        providerCostUsd: 0.08,
      };
    };
    const route = {
      ...makeRoute(first),
      fallback: makeRoute(first === 'fal' ? 'replicate' : 'fal'),
    };
    const run = vi.fn().mockResolvedValue({
      audio_file: { url: 'https://example.test/music.mp3' },
    });
    const runModel = vi.fn().mockResolvedValue('prediction');
    const setting = vi.fn().mockResolvedValue(null);
    const prisma = asPrismaService({
      modelProviderOffer: {
        findFirst: vi.fn().mockImplementation(async ({ where: { id } }) => {
          const { endpoint } = makeRoute(id);
          return {
            model: { key: model },
            executionModel: {
              endpoint,
              key: endpoint,
              provider: id,
              providerInputSchema: {
                type: 'object',
                properties: { prompt: { type: 'string' } },
                required: ['prompt'],
                additionalProperties: false,
              },
              reviewedProviderContractVersion: 'reviewed',
            },
          };
        }),
      },
      providerRoutingSetting: { findUnique: setting },
    });
    const registry = new MusicGenerationProviderRegistryService(
      new FalMusicGenerationProviderAdapter({ run } as never),
      { supports: () => false } as never,
      new ReplicateMusicGenerationProviderAdapter(
        {} as never,
        { runModel } as never,
      ),
      prisma,
    );
    const request = {
      model,
      organizationId: 'org',
      modelCategory: ModelCategory.MUSIC,
      modelEndpoint: model,
      modelProvider: ModelProvider.FAL,
      createMusicDto: Object.assign(new CreateMusicDto(), {
        instrumental: true,
        text: 'test prompt',
      }),
      prompt: 'test prompt',
      outputs: 1,
      seed: -1,
      quote: {
        modelKey: model,
        rateVersion: 'reviewed',
        routedDispatch: route,
      },
    };
    return { request, run, runModel, registry, setting };
  }
  it('submits the composed prompt to the quoted provider and returns its identity for completion', async () => {
    const f = setup();
    expect(await f.registry.generate(f.request)).toEqual({
      externalId: 'prediction',
      provider: 'replicate',
    });
    expect(f.runModel.mock.calls).toEqual([
      [
        remote,
        { prompt: 'test prompt (instrumental, no vocals or lyrics)' },
        undefined,
      ],
    ]);
    expect(f.run).not.toHaveBeenCalled();
  });
  it('carries the same text through a confirmed refusal in either direction', async () => {
    const first = setup();
    first.runModel.mockRejectedValue(
      new ReplicateSubmissionRefusedError(
        new ReplicateProviderError(
          AgentFailureReason.RATE_LIMITED,
          'throttle',
          { isRetryable: true, statusCode: 429 },
        ),
      ),
    );
    expect(await first.registry.generate(first.request)).toMatchObject({
      provider: 'fal',
      outputUrl: 'https://example.test/music.mp3',
    });
    expect(first.run.mock.calls[0][1]).toEqual(first.runModel.mock.calls[0][1]);
    const second = setup('fal');
    Object.assign(second.request.createMusicDto, {
      instrumental: false,
      lyrics: 'test words',
    });
    second.run.mockRejectedValue(
      new FalOutOfCreditError({ isCustomerKey: false }),
    );
    expect(await second.registry.generate(second.request)).toEqual({
      externalId: 'prediction',
      provider: 'replicate',
    });
    expect(second.runModel.mock.calls[0][1]).toEqual({
      prompt: 'test prompt\n\nLyrics:\ntest words',
    });
    expect(second.run.mock.calls[0][1]).toEqual(
      second.runModel.mock.calls[0][1],
    );
  });
  it('never retries an uncertain result or a status error after acceptance', async () => {
    for (const error of [
      new Error('connection lost'),
      new ReplicateProviderError(
        AgentFailureReason.INSUFFICIENT_CREDITS,
        'status',
        { isRetryable: false },
      ),
    ]) {
      const f = setup();
      f.runModel.mockRejectedValue(error);
      await expect(f.registry.generate(f.request)).rejects.toBe(error);
      expect(f.run).not.toHaveBeenCalled();
    }
    const f = setup('fal');
    f.run.mockResolvedValue({});
    await expect(f.registry.generate(f.request)).rejects.toThrow('no audio');
    expect(f.runModel).not.toHaveBeenCalled();
  });
  it('checks operator controls and the reviewed version before submission', async () => {
    const f = setup();
    f.setting.mockResolvedValueOnce({ isActive: false });
    await expect(f.registry.generate(f.request)).rejects.toThrow(
      'routing changed',
    );
    f.request.quote.rateVersion = 'stale';
    await expect(f.registry.generate(f.request)).rejects.toThrow(
      'offer changed',
    );
    expect(f.runModel).not.toHaveBeenCalled();
    expect(f.run).not.toHaveBeenCalled();
  });
  it('never hands a customer credential or its refusal to another host', async () => {
    const f = setup();
    const error = new FalOutOfCreditError({ isCustomerKey: true });
    f.run.mockRejectedValue(error);
    await expect(
      f.registry.generate({ ...f.request, apiKeyOverride: 'own-key' }),
    ).rejects.toBe(error);
    expect(f.run.mock.calls[0][2]).toBe('own-key');
    expect(f.runModel).not.toHaveBeenCalled();
  });
});
