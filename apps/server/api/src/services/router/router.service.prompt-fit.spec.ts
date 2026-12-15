import type { ModelDocument } from '@api/collections/models/schemas/model.schema';
import type { ModelsService } from '@api/collections/models/services/models.service';
import type { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import type { ModelOutcomeFeedbackService } from '@api/services/router/model-outcome-feedback.service';
import type { PromptFitService } from '@api/services/router/prompt-fit.service';
import { RouterService } from '@api/services/router/router.service';
import { RoutingSignalsService } from '@api/services/router/routing-signals.service';
import { ModelCategory, ModelLifecycle } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';

function model(overrides: Record<string, unknown>): ModelDocument {
  return {
    capabilities: [],
    category: ModelCategory.IMAGE,
    cost: 50,
    costTier: 'medium',
    id: String(overrides.key),
    isActive: true,
    isDefault: false,
    isDeleted: false,
    isDiscovered: false,
    isFree: false,
    isHighlighted: false,
    label: String(overrides.key),
    lifecycle: ModelLifecycle.RECOMMENDED,
    organizationId: null,
    provider: 'test-provider',
    qualityTier: 'standard',
    recommendedFor: [],
    speedTier: 'medium',
    supportsFeatures: [],
    ...overrides,
  } as unknown as ModelDocument;
}

describe('RouterService prompt fit, strengths and outcomes', () => {
  let models: ModelDocument[];
  let classify: ReturnType<typeof vi.fn>;
  let getAdjustments: ReturnType<typeof vi.fn>;

  function build(options: { withSignals?: boolean } = {}): RouterService {
    const modelsService = {
      findAllActive: vi.fn(async () => models),
      findBillablePricingProfile: vi.fn(async (key: string) =>
        billableProfile({ key }),
      ),
      findOne: vi.fn(),
    } as unknown as ModelsService;
    const logger = createMockLogger();
    const orgSettings = {
      resolveEnabledModelIds: vi.fn(async () =>
        models.map((entry) => String(entry.id)),
      ),
    } as unknown as OrganizationSettingsService;
    return new RouterService(
      logger,
      modelsService,
      orgSettings,
      options.withSignals === false
        ? undefined
        : new RoutingSignalsService(
            { classify } as unknown as PromptFitService,
            { getAdjustments } as unknown as ModelOutcomeFeedbackService,
          ),
    );
  }

  beforeEach(() => {
    classify = vi.fn(async () => null);
    getAdjustments = vi.fn(async () => new Map<string, number>());
    models = [];
  });

  describe('prompt-fit classification', () => {
    it('picks the model strong at what the classifier says the prompt asks for', async () => {
      models = [
        model({ key: 'a-generalist' }),
        model({ key: 'z-portrait-model', recommendedFor: ['portrait'] }),
      ];
      classify.mockResolvedValue({ confidence: 0.9, label: 'portrait' });

      // The keyword table sees nothing in this prompt; the classifier does.
      const result = await build().selectModel({
        category: ModelCategory.IMAGE,
        prompt: 'Maya, 34, laughing at her desk',
      });

      expect(result.selectedModel).toBe('z-portrait-model');
      expect(result.analysis.fit).toEqual({
        confidence: 0.9,
        label: 'portrait',
      });
      expect(result.autoModel).toEqual({
        prioritize: 'balanced',
        reasons: ['prompt_strength'],
        strengths: ['portrait'],
      });
      expect(result.reason).toBe('strong at portrait');
    });

    it('lets the classifier override a misleading keyword', async () => {
      models = [
        model({ key: 'a-landscape', recommendedFor: ['landscape'] }),
        model({ key: 'z-text', recommendedFor: ['text-rendering'] }),
      ];
      classify.mockResolvedValue({ confidence: 0.8, label: 'text-rendering' });

      const result = await build().selectModel({
        category: ModelCategory.IMAGE,
        prompt: 'A poster that says OUTDOOR LANDSCAPE SALE in bold letters',
      });

      expect(result.selectedModel).toBe('z-text');
      expect(result.analysis.detectedFeatures).toEqual(['text-rendering']);
    });

    it('treats a general answer as no feature at all', async () => {
      models = [model({ key: 'a-model' })];
      classify.mockResolvedValue({ confidence: 0.9, label: 'general' });

      const result = await build().selectModel({
        category: ModelCategory.IMAGE,
        prompt: 'a photo of a landscape',
      });

      expect(result.analysis.detectedFeatures).toEqual([]);
      expect(result.autoModel.reasons).toEqual(['only_available']);
    });

    it('falls back to the keyword table when the classifier has no answer', async () => {
      models = [
        model({ key: 'a-generalist' }),
        model({ key: 'z-photo', recommendedFor: ['photorealistic'] }),
      ];

      const result = await build().selectModel({
        category: ModelCategory.IMAGE,
        prompt: 'A photorealistic street at dusk',
      });

      expect(result.selectedModel).toBe('z-photo');
      expect(result.analysis.fit).toBeUndefined();
      expect(result.analysis.detectedFeatures).toContain('photorealistic');
    });

    it('runs with no routing signals wired at all', async () => {
      models = [model({ key: 'only-model' })];

      const result = await build({ withSignals: false }).selectModel({
        category: ModelCategory.IMAGE,
        prompt: 'A photorealistic street at dusk',
      });

      expect(result.selectedModel).toBe('only-model');
      expect(classify).not.toHaveBeenCalled();
    });

    it.each(['speed', 'cost'] as const)(
      'does not classify or read outcomes for an image on %s priority',
      async (prioritize) => {
        models = [model({ key: 'only-model' })];

        await build().selectModel({
          category: ModelCategory.IMAGE,
          prioritize,
          prompt: 'A portrait of a person',
        });

        expect(classify).not.toHaveBeenCalled();
        expect(getAdjustments).not.toHaveBeenCalled();
      },
    );

    it('still classifies video on cost priority', async () => {
      models = [model({ category: ModelCategory.VIDEO, key: 'video-model' })];

      await build().selectModel({
        category: ModelCategory.VIDEO,
        prioritize: 'cost',
        prompt: 'A drone shot over a coastline',
      });

      expect(classify).toHaveBeenCalledWith(
        expect.objectContaining({ category: ModelCategory.VIDEO }),
      );
    });

    it('hands the classifier the keyword guess for agreement tracking', async () => {
      models = [model({ key: 'only-model' })];

      await build().selectModel({
        category: ModelCategory.IMAGE,
        organizationId: 'org-1',
        prompt: 'A cinematic city at night',
      });

      expect(classify).toHaveBeenCalledWith({
        category: ModelCategory.IMAGE,
        deterministicLabel: 'cinematic',
        organizationId: 'org-1',
        prompt: 'A cinematic city at night',
      });
    });
  });

  describe('derived strengths', () => {
    it('credits a discovered model with strengths from its provider description', async () => {
      models = [
        model({ key: 'a-plain', label: 'Plain' }),
        model({
          description: 'Renders legible text and logos on posters',
          isDiscovered: true,
          key: 'z-discovered',
          label: 'Discovered',
          reviewStatus: 'approved',
        }),
      ];
      classify.mockResolvedValue({ confidence: 0.9, label: 'text-rendering' });

      const result = await build().selectModel({
        category: ModelCategory.IMAGE,
        prompt: 'Grand opening poster',
      });

      expect(result.selectedModel).toBe('z-discovered');
    });

    it('lets an operator-set list replace what the metadata suggests', async () => {
      models = [
        model({
          description: 'Renders legible text and logos on posters',
          key: 'a-overridden',
          operatorOverriddenFields: ['recommendedFor'],
          recommendedFor: [],
        }),
        model({ key: 'z-listed', recommendedFor: ['text-rendering'] }),
      ];
      classify.mockResolvedValue({ confidence: 0.9, label: 'text-rendering' });

      const result = await build().selectModel({
        category: ModelCategory.IMAGE,
        prompt: 'Grand opening poster',
      });

      expect(result.selectedModel).toBe('z-listed');
    });
  });

  describe('outcome feedback', () => {
    it('nudges a close call toward the model that keeps delivering', async () => {
      models = [model({ key: 'a-flaky' }), model({ key: 'z-reliable' })];
      getAdjustments.mockResolvedValue(
        new Map([
          ['a-flaky', -10],
          ['z-reliable', 4],
        ]),
      );

      const result = await build().selectModel({
        category: ModelCategory.IMAGE,
        prompt: 'A mountain lake',
      });

      expect(result.selectedModel).toBe('z-reliable');
      expect(result.autoModel.reasons).toEqual(['past_results']);
    });

    it('does not let a small nudge overturn the quality tier', async () => {
      models = [
        model({ key: 'a-ultra', qualityTier: 'ultra' }),
        model({ key: 'z-standard' }),
      ];
      getAdjustments.mockResolvedValue(new Map([['z-standard', 8]]));

      const result = await build().selectModel({
        category: ModelCategory.IMAGE,
        prioritize: 'quality',
        prompt: 'A mountain lake',
      });

      expect(result.selectedModel).toBe('a-ultra');
      // The other model had the better results, so they are not a reason here.
      expect(result.autoModel.reasons).toEqual(['priority']);
      expect(result.reason).toBe('best fit for highest quality');
    });

    it('picks identically for quote and run with the same inputs', async () => {
      models = [model({ key: 'a-model' }), model({ key: 'z-model' })];
      classify.mockResolvedValue({ confidence: 0.7, label: 'landscape' });
      getAdjustments.mockResolvedValue(new Map([['z-model', 2]]));
      const router = build();

      const quote = await router.selectModel({
        category: ModelCategory.IMAGE,
        prompt: 'Misty valley',
      });
      const run = await router.selectModel({
        category: ModelCategory.IMAGE,
        prompt: 'Misty valley',
      });

      expect(run.selectedModel).toBe(quote.selectedModel);
    });
  });

  describe('why the model was chosen', () => {
    it('leaves out a strength the next best model shares', async () => {
      models = [
        model({ key: 'a-photo', recommendedFor: ['photorealistic'] }),
        model({
          isDefault: true,
          key: 'z-photo',
          recommendedFor: ['photorealistic'],
        }),
      ];

      const result = await build().selectModel({
        category: ModelCategory.IMAGE,
        prompt: 'a photorealistic lake',
      });

      expect(result.selectedModel).toBe('z-photo');
      expect(result.autoModel).toEqual({
        prioritize: 'balanced',
        reasons: ['default'],
      });
    });

    it('claims no advantage when the next best model scored the same', async () => {
      models = [model({ key: 'a-model' }), model({ key: 'z-model' })];

      const result = await build().selectModel({
        category: ModelCategory.IMAGE,
        prompt: 'A mountain lake',
      });

      expect(result.autoModel.reasons).toEqual(['tie']);
    });

    it('puts the factor with the largest lead first', async () => {
      models = [
        model({ key: 'a-plain' }),
        model({
          isDefault: true,
          key: 'z-portrait',
          recommendedFor: ['portrait'],
        }),
      ];
      classify.mockResolvedValue({ confidence: 0.9, label: 'portrait' });
      getAdjustments.mockResolvedValue(new Map([['z-portrait', 8]]));

      const result = await build().selectModel({
        category: ModelCategory.IMAGE,
        prompt: 'Maya, 34, laughing at her desk',
      });

      expect(result.autoModel.reasons).toEqual([
        'prompt_strength',
        'past_results',
        'default',
      ]);
    });
  });
});
