import type { CacheService } from '@api/services/cache/cache.service';
import {
  PROMPT_FIT_DECISION_POINT,
  PROMPT_FIT_MIN_CONFIDENCE,
  PromptFitService,
} from '@api/services/router/prompt-fit.service';
import type { TypedDecisionService } from '@api/services/typed-decisions/typed-decision.service';
import { ModelCategory } from '@genfeedai/contracts';
import type { LoggerService } from '@libs/logger/logger.service';

describe('PromptFitService', () => {
  let choose: ReturnType<typeof vi.fn>;
  let isProviderBound: ReturnType<typeof vi.fn>;
  let cache: Map<string, unknown>;
  let cacheService: CacheService;
  const logger = { debug: vi.fn(), warn: vi.fn() } as unknown as LoggerService;

  function build(withCache = true): PromptFitService {
    return new PromptFitService(
      { choose, isProviderBound } as unknown as TypedDecisionService,
      logger,
      withCache ? cacheService : undefined,
    );
  }

  beforeEach(() => {
    choose = vi.fn(async () => ({ confidence: 0.9, value: 'portrait' }));
    isProviderBound = vi.fn(async () => true);
    cache = new Map();
    cacheService = {
      generateKey: (...parts: Array<string | number>) => parts.join(':'),
      getOrSetWithLock: vi.fn(
        async (key: string, factory: () => Promise<unknown>) => {
          if (cache.has(key)) return cache.get(key);
          const value = await factory();
          if (value !== undefined) cache.set(key, value);
          return value;
        },
      ),
    } as unknown as CacheService;
  });

  it('asks one choice over the strength vocabulary plus general', async () => {
    const fit = await build().classify({
      category: ModelCategory.IMAGE,
      deterministicLabel: 'general',
      organizationId: 'org-1',
      prompt: '  Maya laughing at her desk ',
    });

    expect(fit).toEqual({ confidence: 0.9, label: 'portrait' });
    const [params, context] = choose.mock.calls[0];
    expect(params.options).toEqual([
      'photorealistic',
      'portrait',
      'landscape',
      'cinematic',
      'artistic',
      'product',
      'text-rendering',
      'general',
    ]);
    expect(params.state).toEqual({
      category: ModelCategory.IMAGE,
      prompt: 'Maya laughing at her desk',
    });
    expect(context).toMatchObject({
      decisionPoint: PROMPT_FIT_DECISION_POINT,
      deterministicAnswer: 'general',
      organizationId: 'org-1',
    });
  });

  it('sends only the opening of a long prompt', async () => {
    await build().classify({
      category: ModelCategory.VIDEO,
      prompt: 'x'.repeat(5_000),
    });

    expect(choose.mock.calls[0][0].state.prompt).toHaveLength(600);
  });

  it('makes no call when no provider is bound', async () => {
    isProviderBound.mockResolvedValue(false);

    expect(
      await build().classify({
        category: ModelCategory.IMAGE,
        prompt: 'A portrait',
      }),
    ).toBeNull();
    expect(choose).not.toHaveBeenCalled();
  });

  it.each([
    ModelCategory.TEXT,
    ModelCategory.VOICE,
    ModelCategory.MUSIC,
    ModelCategory.IMAGE_EDIT,
  ])('does not classify %s prompts', async (category) => {
    expect(await build().classify({ category, prompt: 'hello' })).toBeNull();
    expect(choose).not.toHaveBeenCalled();
  });

  it('does not classify an empty prompt', async () => {
    expect(
      await build().classify({ category: ModelCategory.IMAGE, prompt: '   ' }),
    ).toBeNull();
    expect(choose).not.toHaveBeenCalled();
  });

  it('returns null when the decision has no answer', async () => {
    choose.mockResolvedValue(null);

    expect(
      await build().classify({
        category: ModelCategory.IMAGE,
        prompt: 'A portrait',
      }),
    ).toBeNull();
  });

  it('returns null under the confidence floor', async () => {
    choose.mockResolvedValue({
      confidence: PROMPT_FIT_MIN_CONFIDENCE - 0.01,
      value: 'portrait',
    });

    expect(
      await build().classify({
        category: ModelCategory.IMAGE,
        prompt: 'A portrait',
      }),
    ).toBeNull();
  });

  it('gives quote and run the same answer from one decision', async () => {
    const service = build();
    const request = {
      category: ModelCategory.IMAGE,
      organizationId: 'org-1',
      prompt: 'Maya laughing at her desk',
    };

    const quote = await service.classify(request);
    choose.mockResolvedValue({ confidence: 0.95, value: 'landscape' });
    const run = await service.classify(request);

    expect(run).toEqual(quote);
    expect(choose).toHaveBeenCalledTimes(1);
  });

  it('never stores a miss', async () => {
    choose.mockResolvedValueOnce(null);
    const service = build();
    const request = {
      category: ModelCategory.IMAGE,
      prompt: 'Maya laughing at her desk',
    };

    expect(await service.classify(request)).toBeNull();
    expect(await service.classify(request)).toEqual({
      confidence: 0.9,
      label: 'portrait',
    });
  });

  it('keeps one workspace answer from reaching another', async () => {
    const service = build();
    await service.classify({
      category: ModelCategory.IMAGE,
      organizationId: 'org-1',
      prompt: 'Same prompt',
    });
    await service.classify({
      category: ModelCategory.IMAGE,
      organizationId: 'org-2',
      prompt: 'Same prompt',
    });

    expect(choose).toHaveBeenCalledTimes(2);
  });

  it('works with no cache available', async () => {
    expect(
      await build(false).classify({
        category: ModelCategory.IMAGE,
        prompt: 'A portrait',
      }),
    ).toEqual({ confidence: 0.9, label: 'portrait' });
  });
});
