import { ModelsService } from '@api/collections/models/services/models.service';
import type { OptimizerAnalysisContinuation } from '@api/collections/optimizers/services/optimizer-analysis-continuation.types';
import { OptimizersService } from '@api/collections/optimizers/services/optimizers.service';
import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { DEFAULT_TEXT_MODEL } from '@api/constants/default-text-model.constant';
import type { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

vi.unmock('@genfeedai/prisma');

const ANALYSIS = {
  breakdown: {
    clarity: 80,
    engagement: 70,
    platformOptimization: 60,
    readability: 90,
    viralPotential: 50,
  },
  overallScore: 90,
  suggestions: [],
};
const CONTENT = {
  content: 'Actual content',
  contentType: 'caption' as const,
};
const PER_TOKEN = {
  cost: 0,
  inputCostPerMillionTokens: 1000,
  outputCostPerMillionTokens: 1000,
  pricingType: 'per-token',
};

type Request = { messages: Array<{ content: string }>; model: string };

/** The real optimizer, model catalog and structured answers; the provider is a fake. */
function createWorld(price: Row | null = { cost: 2, pricingType: 'flat' }) {
  const tables = createInMemoryTables({
    relations: {
      model: {
        providerContracts: {
          from: 'id',
          isMany: true,
          table: 'providerContract',
          to: 'modelId',
        },
        providerOffers: {
          from: 'id',
          isMany: true,
          table: 'providerOffer',
          to: 'modelId',
        },
      },
    },
  });
  const prisma = asPrismaService(createInMemoryPrisma(tables) as object);
  if (price)
    tables.insert('model', {
      isActive: true,
      key: DEFAULT_TEXT_MODEL,
      organizationId: null,
      ...price,
    });
  const provider = {
    /** The answers still to come; the last one repeats. */
    answers: [JSON.stringify(ANALYSIS)],
    requests: [] as Request[],
  };
  const service = new OptimizersService(
    prisma,
    createMockLogger(),
    new ModelsService(prisma, createMockLogger()),
    new ReplicateService(
      {} as unknown as PlatformSettingsService,
      asConfigService({ get: () => 'test-key' }),
      createMockLogger(),
      {
        chatCompletion: async (request: Request) => {
          provider.requests.push(request);
          const [content] = provider.answers;
          if (provider.answers.length > 1) provider.answers.shift();
          return { choices: [{ message: { content } }] };
        },
      } as unknown as OpenRouterService,
    ),
  );
  /** Everything the caller was asked or told, oldest first. */
  const calls: string[] = [];
  const trusted: OptimizerAnalysisContinuation = {
    acceptedAttempt: async (credits) => {
      calls.push(`paid ${credits}`);
    },
    beforeAttempt: async (credits) => {
      calls.push(`may cost ${credits}`);
    },
    reauthorize: async () => {
      calls.push('allowed?');
    },
    scoreBinding: {
      materialHash: `sha256:${'a'.repeat(64)}`,
      outputId: 'output-1',
      postId: 'post-1',
      responseId: 'response-1',
      strategyId: 'strategy-1',
      workflowExecutionId: 'run-1',
    },
  };
  /** A caller that loses its access at the given check. */
  const revokedAt = (check: number) => {
    let checks = 0;
    return {
      ...trusted,
      reauthorize: async () => {
        checks += 1;
        if (checks === check) throw new Error('Access withdrawn');
      },
    };
  };
  const charges: number[] = [];
  return {
    analyze: (budget?: number, continuation?: OptimizerAnalysisContinuation) =>
      service.analyzeContent(
        CONTENT,
        'org-1',
        'user-1',
        (credits) => charges.push(credits),
        budget,
        continuation,
      ),
    calls,
    charges,
    provider,
    revokedAt,
    scores: () => tables.table('contentScore'),
    service,
    trusted,
  };
}

describe('OptimizersService within a credit budget', () => {
  describe('the quote', () => {
    it('is the price of the longest answer to the real question', async () => {
      const world = createWorld(PER_TOKEN);
      const dto = { ...CONTENT, goals: ['reach'], platform: 'twitter' };

      const quote = await world.service.estimateAnalysisCredits(
        dto,
        world.trusted.reauthorize,
      );

      expect(world.provider.requests).toEqual([]);
      expect(world.scores()).toEqual([]);
      expect(world.calls).toEqual(['allowed?', 'allowed?']);
      await world.service.analyzeContent(
        dto,
        'org-1',
        'user-1',
        undefined,
        quote,
        world.trusted,
      );
      // Four characters a token, 2048 tokens at most, 1000 credits a million.
      const [{ messages }] = world.provider.requests;
      const [{ content: question }] = messages;
      expect(question).toContain('caption content for twitter');
      expect(question).toContain('focusing on: reach');
      expect(question).toContain('Actual content');
      expect(quote).toBeGreaterThan((question.length / 4 + 2048) / 1000);
      expect(quote).toBeLessThan((question.length / 4 + 2048) / 1000 + 0.02);
      expect(world.calls).toContain(`may cost ${quote}`);
    });

    it.each<[string, Row | null]>([
      ['there is no price', null],
      ['the price is negative', { cost: -1, pricingType: 'flat' }],
      [
        'half the price is missing',
        { inputCostPerMillionTokens: 1, pricingType: 'per-token' },
      ],
    ])('is refused when %s, and so is the analysis', async (_case, price) => {
      const world = createWorld(price);

      await expect(
        world.service.estimateAnalysisCredits(CONTENT, async () => {}),
      ).rejects.toThrow('Model pricing');
      await expect(world.analyze(10)).rejects.toThrow();

      expect(world.provider.requests).toEqual([]);
    });

    it.each([1, 2])(
      'is refused to a caller without access (check %i)',
      async (check) => {
        const world = createWorld();

        await expect(
          world.service.estimateAnalysisCredits(
            CONTENT,
            world.revokedAt(check).reauthorize,
          ),
        ).rejects.toThrow('Access withdrawn');
      },
    );
  });

  describe('the analysis', () => {
    it('asks before each attempt and stores what the score belongs to', async () => {
      const world = createWorld();
      world.provider.answers.unshift('{}');

      await expect(world.analyze(10, world.trusted)).resolves.toMatchObject({
        data: { overallScore: 90 },
      });

      const attempt = [
        'allowed?',
        'may cost 2',
        'allowed?',
        'paid 2',
        'allowed?',
      ];
      expect(world.calls).toEqual([
        'allowed?',
        ...attempt,
        ...attempt,
        'allowed?',
        'allowed?',
      ]);
      expect(world.provider.requests).toHaveLength(2);
      expect(world.charges).toEqual([2, 2]);
      expect(world.scores()).toMatchObject([
        {
          data: {
            ...ANALYSIS,
            breakoutQuality: world.trusted.scoreBinding,
            content: 'Actual content',
            userId: 'user-1',
          },
          organizationId: 'org-1',
        },
      ]);
    });

    it('stores no such link for an ordinary caller', async () => {
      const world = createWorld();

      await world.analyze();

      const [{ data }] = world.scores();
      expect(data).toMatchObject({ overallScore: 90 });
      expect(data).not.toHaveProperty('breakoutQuality');
      expect(world.charges).toEqual([2]);
    });

    it.each([
      [1, 0, 0],
      [2, 0, 0],
      [3, 0, 0],
      [4, 1, 0],
      [5, 1, 0],
      [6, 1, 1],
    ])(
      'stops when access is withdrawn at check %i',
      async (check, requests, scores) => {
        const world = createWorld();

        await expect(world.analyze(10, world.revokedAt(check))).rejects.toThrow(
          'Access withdrawn',
        );

        expect(world.provider.requests).toHaveLength(requests);
        // What was used is charged, whatever happens next.
        expect(world.charges).toHaveLength(requests);
        expect(world.scores()).toHaveLength(scores);
      },
    );

    it.each([0, 1, Number.NaN])(
      'does not start with %s credits left',
      async (budget) => {
        const world = createWorld();

        await expect(world.analyze(budget)).rejects.toThrow('credit budget');

        expect(world.provider.requests).toEqual([]);
        expect(world.charges).toEqual([]);
      },
    );

    it.each([
      [3, 1],
      [4, 2],
    ])('with %i credits can afford %i attempts', async (budget, attempts) => {
      const world = createWorld();
      world.provider.answers.unshift('{}');

      const run = world.analyze(budget);

      if (attempts === 1) await expect(run).rejects.toThrow('credit budget');
      else await run;
      expect(world.provider.requests).toHaveLength(attempts);
      expect(world.charges).toEqual(Array(attempts).fill(2));
      expect(world.scores()).toHaveLength(attempts - 1);
    });

    it('needs a budget to run for a trusted caller', async () => {
      const world = createWorld();

      await expect(world.analyze(undefined, world.trusted)).rejects.toThrow(
        'bounded credit budget',
      );
      expect(world.provider.requests).toEqual([]);
    });
  });
});
