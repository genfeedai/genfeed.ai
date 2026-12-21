import {
  BYOK_MODEL_ROUTES,
  BYOK_PROVIDERS_WITHOUT_MODEL_ROUTE,
  MODEL_PROVIDERS_WITHOUT_BYOK,
  modelKeyToByokProvider,
  modelProviderToByokProvider,
  resolveModelByokKey,
  resolveModelByokProvider,
} from '@api/services/byok/byok-provider-map.util';
import { ByokProvider, ModelProvider } from '@genfeedai/contracts';

describe('byok-provider-map.util', () => {
  it.each([
    [ModelProvider.GOOGLE, ByokProvider.GOOGLE],
    [ModelProvider.XAI, ByokProvider.XAI],
    [ModelProvider.BFL, ByokProvider.BFL],
    [ModelProvider.RUNWAY, ByokProvider.RUNWAY],
    [ModelProvider.OPENAI, ByokProvider.OPENAI],
  ])(
    'maps explicit direct identity %s without a model prefix',
    (provider, expected) => {
      expect(modelProviderToByokProvider(provider)).toBe(expected);
      expect(resolveModelByokProvider('unprefixed-model', provider)).toBe(
        expected,
      );
    },
  );

  it.each([
    ['fal-ai/seedream-5.5', ModelProvider.FLIQ, ByokProvider.FLIQ],
    ['bytedance/seedance-2.5', ModelProvider.FLIQ, ByokProvider.FLIQ],
    ['fal-ai/seedream-5.5', ModelProvider.FAL, ByokProvider.FAL],
    ['google/nano-banana-pro', ModelProvider.REPLICATE, ByokProvider.REPLICATE],
    ['openai/gpt-image-2', ModelProvider.REPLICATE, ByokProvider.REPLICATE],
    [
      'black-forest-labs/flux-2-pro',
      ModelProvider.REPLICATE,
      ByokProvider.REPLICATE,
    ],
    ['black-forest-labs/flux-2-pro', ModelProvider.FAL, ByokProvider.FAL],
    ['runwayml/gen-4.5', ModelProvider.REPLICATE, ByokProvider.REPLICATE],
    ['x-ai/grok-4', ModelProvider.OPENROUTER, ByokProvider.OPENROUTER],
  ])(
    'preserves the aggregator route for %s through %s',
    (model, provider, expected) => {
      expect(resolveModelByokProvider(model, provider)).toBe(expected);
    },
  );

  it.each([
    'google/nano-banana-pro',
    'black-forest-labs/flux-2-pro',
    'runwayml/gen-4.5',
    'xai/grok-imagine-image',
  ])('does not add a direct prefix rule for %s', (model) => {
    expect(modelKeyToByokProvider(model)).toBeUndefined();
  });

  it('routes voyager/ models through the org Voyager key, never a platform route', () => {
    expect(resolveModelByokProvider('voyager/seedance-2-0')).toBe(
      ByokProvider.VOYAGER,
    );
    // A catalog row that still says Replicate must not steal the Voyager key.
    expect(
      resolveModelByokProvider('voyager/seedance-2-0', ModelProvider.REPLICATE),
    ).toBe(ByokProvider.VOYAGER);
  });

  it('routes both exact Crun launch keys through Crun credentials', () => {
    expect(modelProviderToByokProvider(ModelProvider.CRUN)).toBe(
      ByokProvider.CRUN,
    );
    expect(
      resolveModelByokProvider(
        'crun/google/nano-banana-pro',
        ModelProvider.CRUN,
      ),
    ).toBe(ByokProvider.CRUN);
    expect(
      resolveModelByokProvider(
        'crun/bytedance/seedream-4-5',
        ModelProvider.CRUN,
      ),
    ).toBe(ByokProvider.CRUN);
    expect(modelKeyToByokProvider('google/nano-banana-pro')).toBeUndefined();
    expect(modelKeyToByokProvider('bytedance/seedream-4-5')).toBeUndefined();
  });

  describe('modelProviderToByokProvider', () => {
    it('should map REPLICATE to REPLICATE', () => {
      expect(modelProviderToByokProvider(ModelProvider.REPLICATE)).toBe(
        ByokProvider.REPLICATE,
      );
    });

    it('should map FAL to FAL', () => {
      expect(modelProviderToByokProvider(ModelProvider.FAL)).toBe(
        ByokProvider.FAL,
      );
    });

    it('should map OPENROUTER to OPENROUTER', () => {
      expect(modelProviderToByokProvider(ModelProvider.OPENROUTER)).toBe(
        ByokProvider.OPENROUTER,
      );
    });

    it('should return undefined for unknown provider', () => {
      expect(modelProviderToByokProvider('unknown')).toBeUndefined();
    });

    // #5294 GENFEED_AI dispatches through Genfeed's own hosted fleet, never
    // through a caller-supplied key — mapping it to REPLICATE let an org's
    // own Replicate BYOK key bypass credits for generation Genfeed still paid
    // to run.
    it('should not map GENFEED_AI to any BYOK provider', () => {
      expect(
        modelProviderToByokProvider(ModelProvider.GENFEED_AI),
      ).toBeUndefined();
    });
  });

  describe('modelKeyToByokProvider', () => {
    it('should map argil/ prefix to ARGIL', () => {
      expect(modelKeyToByokProvider('argil/atom')).toBe(ByokProvider.ARGIL);
    });

    it('should map heygen/ prefix to HEYGEN', () => {
      expect(modelKeyToByokProvider('heygen/avatar')).toBe(ByokProvider.HEYGEN);
    });

    it('should map fal-ai/ prefix to FAL', () => {
      expect(modelKeyToByokProvider('fal-ai/flux')).toBe(ByokProvider.FAL);
    });

    it('should map x-ai/ prefix to OPENROUTER', () => {
      expect(modelKeyToByokProvider('x-ai/grok-4')).toBe(
        ByokProvider.OPENROUTER,
      );
    });

    it('should return undefined for unknown prefix', () => {
      expect(modelKeyToByokProvider('unknown/model')).toBeUndefined();
    });

    // #5294 see the GENFEED_AI note above.
    it('should not map the genfeed-ai/ prefix to any BYOK provider', () => {
      expect(modelKeyToByokProvider('genfeed-ai/some-model')).toBeUndefined();
    });
  });

  describe('resolveModelByokProvider', () => {
    it.each([
      ['higgsfield-ai/soul/v2/standard', ByokProvider.HIGGSFIELD],
      ['higgsfield-ai/dop/turbo', ByokProvider.HIGGSFIELD],
      ['higgsfield/genjutsu/motion-transfer/v1.0', ByokProvider.HIGGSFIELD],
      ['heygen/avatar', ByokProvider.HEYGEN],
      ['heygen/heygen-video-1', ByokProvider.HEYGEN],
    ])(
      'prefers the model-key provider for %s over a Replicate catalog fallback',
      (modelKey, expectedProvider) => {
        expect(
          resolveModelByokProvider(modelKey, ModelProvider.REPLICATE),
        ).toBe(expectedProvider);
      },
    );

    it('falls back to the catalog provider when the model key has no provider prefix', () => {
      expect(
        resolveModelByokProvider('vendor/unknown', ModelProvider.REPLICATE),
      ).toBe(ByokProvider.REPLICATE);
    });

    it('preserves catalog precedence for OpenRouter-proxied provider keys', () => {
      expect(
        resolveModelByokProvider(
          'anthropic/claude-4.5-sonnet',
          ModelProvider.OPENROUTER,
        ),
      ).toBe(ByokProvider.OPENROUTER);
    });

    // #5294 GENFEED_AI hosted models dispatch through Genfeed's own fleet;
    // no BYOK key should ever bypass credits for them.
    it('never resolves a BYOK provider for GENFEED_AI hosted models', () => {
      expect(
        resolveModelByokProvider(
          'genfeed-ai/some-model',
          ModelProvider.GENFEED_AI,
        ),
      ).toBeUndefined();
    });
  });

  describe('route table completeness', () => {
    it('places every ByokProvider in a route or gives a reason it has none', () => {
      const routed = new Set(BYOK_MODEL_ROUTES.map((r) => r.byokProvider));

      for (const provider of Object.values(ByokProvider)) {
        const hasReason = provider in BYOK_PROVIDERS_WITHOUT_MODEL_ROUTE;
        expect(
          routed.has(provider) !== hasReason,
          `${provider} must be in exactly one of BYOK_MODEL_ROUTES or BYOK_PROVIDERS_WITHOUT_MODEL_ROUTE`,
        ).toBe(true);
      }
    });

    it('places every ModelProvider in a route or gives a reason it has none', () => {
      const routed = new Set(BYOK_MODEL_ROUTES.map((r) => r.modelProvider));

      for (const provider of Object.values(ModelProvider)) {
        const hasReason = provider in MODEL_PROVIDERS_WITHOUT_BYOK;
        expect(
          routed.has(provider) !== hasReason,
          `${provider} must be in exactly one of BYOK_MODEL_ROUTES or MODEL_PROVIDERS_WITHOUT_BYOK`,
        ).toBe(true);
      }
    });

    it('never routes GENFEED_AI to a caller-supplied key (#5294)', () => {
      expect(modelProviderToByokProvider(ModelProvider.GENFEED_AI)).toBe(
        undefined,
      );
    });

    it('keeps model-key prefixes unambiguous across providers', () => {
      const prefixes = BYOK_MODEL_ROUTES.flatMap((route) =>
        [
          ...(route.modelKeyPrefixes ?? []),
          ...(route.authoritativeModelKeyPrefixes ?? []),
        ].map((prefix) => [prefix, route.byokProvider] as const),
      );

      for (const [prefix, provider] of prefixes) {
        for (const [other, otherProvider] of prefixes) {
          if (provider !== otherProvider && other.startsWith(prefix)) {
            throw new Error(
              `${other} (${otherProvider}) is shadowed by ${prefix} (${provider})`,
            );
          }
        }
      }
    });

    it('resolves every declared prefix to its own provider', () => {
      for (const route of BYOK_MODEL_ROUTES) {
        for (const prefix of [
          ...(route.modelKeyPrefixes ?? []),
          ...(route.authoritativeModelKeyPrefixes ?? []),
        ]) {
          expect(modelKeyToByokProvider(`${prefix}model`)).toBe(
            route.byokProvider,
          );
        }
      }
    });
  });

  describe('resolveModelByokKey', () => {
    const byokService = {
      resolveApiKey: async (_organizationId: string, provider: ByokProvider) =>
        provider === ByokProvider.FAL
          ? { apiKey: 'fal-key', apiSecret: 'fal-secret' }
          : undefined,
    };

    it('returns the org key for the provider that serves the model', async () => {
      await expect(
        resolveModelByokKey(byokService, 'org-1', 'fal-ai/flux', 'fal'),
      ).resolves.toEqual({
        apiKey: 'fal-key',
        apiSecret: 'fal-secret',
        provider: ByokProvider.FAL,
      });
    });

    it('returns undefined when the org has no key for that provider', async () => {
      await expect(
        resolveModelByokKey(byokService, 'org-1', 'replicate/x', 'replicate'),
      ).resolves.toBeUndefined();
    });
  });

  it("never runs an organization's trained model on the organization's own key", () => {
    expect(
      resolveModelByokProvider(
        'genfeedai/acme/flower-style',
        ModelProvider.REPLICATE,
      ),
    ).toBeUndefined();
  });
});
