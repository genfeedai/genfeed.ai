import { ArticleTextGenerationService } from '@api/collections/articles/services/article-text-generation.service';
import type { RunTextGenerationStepParams } from '@api/collections/articles/services/articles-content.types';
import type { ModelsService } from '@api/collections/models/services/models.service';
import type { ReportedTextUsage } from '@api/helpers/utils/text-pricing/text-pricing.util';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import type { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { runtimeSettingsMock } from '@api-test/helpers/runtime-settings.mock';
import { ModelCategory } from '@genfeedai/contracts';
import type { ConfigService } from '@libs/config/config.service';
import { describe, expect, it } from 'vitest';

/**
 * Focused unit tests for the shared `runTextGenerationStep` prologue that backs
 * generateArticles / generateLongFormArticle / enhance. The key behavioural
 * contract is that the step bills only when an `onBilling` callback is supplied
 * (enhancement is intentionally unbilled) and surfaces the caller-supplied
 * failure message when the model returns no text.
 */

/**
 * The models catalog (lookups recorded, since only charging reads it), a
 * prompt builder and the text model, each recording what it was asked.
 */
function makeService(
  options: {
    completion?: string;
    pricing?: Record<string, unknown>;
    usage?: ReportedTextUsage;
  } = {},
) {
  const modelLookups: unknown[] = [];
  const builtPrompts: {
    model: string;
    options: unknown;
    organizationId: string;
  }[] = [];
  const completions: { input: unknown; model: string }[] = [];
  const models = {
    findOne: async (query: unknown) => {
      modelLookups.push(query);
      return options.pricing ?? { cost: 5, pricingType: 'flat' };
    },
  };
  const replicate = {
    generateTextCompletionWithUsage: async (model: string, input: unknown) => {
      completions.push({ input, model });
      return {
        text: options.completion ?? 'AI OUTPUT',
        usage: options.usage,
      };
    },
  };
  const promptBuilder = {
    buildPrompt: async (
      model: string,
      promptOptions: unknown,
      organizationId: string,
    ) => {
      builtPrompts.push({ model, options: promptOptions, organizationId });
      return { input: { prompt: 'built' } };
    },
  };

  const service = new ArticleTextGenerationService(
    runtimeSettingsMock({ get: () => undefined } as unknown as ConfigService),
    models as unknown as ModelsService,
    replicate as unknown as ReplicateService,
    promptBuilder as unknown as PromptBuilderService,
  );

  return { builtPrompts, completions, modelLookups, service };
}

const baseParams: RunTextGenerationStepParams = {
  basePrompt: 'BASE PROMPT',
  buildPromptOptions: {
    modelCategory: ModelCategory.TEXT,
    systemPromptTemplate: 'ARTICLE',
    temperature: 0.8,
  },
  failureMessage: 'fail',
  harnessContext: { promptBuilder: { brand: { label: 'brand-x' } } },
  model: 'test-model',
  organizationId: 'org-1',
};

describe('ArticleTextGenerationService.runTextGenerationStep', () => {
  it('builds the prompt, runs the model, and returns the raw response', async () => {
    const { builtPrompts, completions, service } = makeService();

    const output = await service.runTextGenerationStep(baseParams);

    expect(output).toBe('AI OUTPUT');
    expect(builtPrompts).toEqual([
      {
        model: 'test-model',
        options: expect.objectContaining({
          brand: { label: 'brand-x' },
          prompt: expect.stringContaining('BASE PROMPT'),
          temperature: 0.8,
        }),
        organizationId: 'org-1',
      },
    ]);
    expect(completions).toEqual([
      { input: { prompt: 'built' }, model: 'test-model' },
    ]);
  });

  it('meters one charge when an onBilling callback is supplied', async () => {
    const { service } = makeService();
    const charges: unknown[] = [];

    await service.runTextGenerationStep({
      ...baseParams,
      onBilling: (charge) => {
        charges.push(charge);
      },
    });

    expect(charges).toEqual([
      expect.objectContaining({ amount: 5, modelKey: 'test-model' }),
    ]);
  });

  it('bills a token-priced model the charge the provider reported', async () => {
    const { service } = makeService({
      pricing: {
        cost: 3,
        inputCostPerMillionTokens: 0.75,
        outputCostPerMillionTokens: 3.75,
        pricingType: 'flat',
      },
      usage: { completion_tokens: 500, cost: 0.00125, prompt_tokens: 1_000 },
    });
    const charges: unknown[] = [];

    await service.runTextGenerationStep({
      ...baseParams,
      onBilling: (charge) => {
        charges.push(charge);
      },
    });

    // $0.00125 reported, x2.0 margin, at $0.01 per credit.
    expect(charges).toEqual([
      {
        amount: 0.25,
        inputTokens: 1_000,
        modelKey: 'test-model',
        outputTokens: 500,
      },
    ]);
  });

  it('never computes a charge when onBilling is omitted (enhance path)', async () => {
    const { modelLookups, service } = makeService();

    await service.runTextGenerationStep(baseParams);

    // calculateTextGenerationCharge() is the only reader of the models catalog.
    expect(modelLookups).toEqual([]);
  });

  it('throws the caller-supplied failure message when the model returns no text', async () => {
    const { service } = makeService({ completion: '' });

    await expect(
      service.runTextGenerationStep({
        ...baseParams,
        failureMessage: 'custom failure message',
      }),
    ).rejects.toThrow('custom failure message');
  });
});
