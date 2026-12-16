import { ArticleTextGenerationService } from '@api/collections/articles/services/article-text-generation.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import type { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { describe, expect, it, vi } from 'vitest';

function createFixture() {
  const platformSettingsService = {
    getFeatureSettings: vi
      .fn()
      .mockResolvedValue({ generationMaxTokens: 4096 }),
  } as unknown as PlatformSettingsService;
  const modelsService = {
    findOne: vi.fn().mockResolvedValue({ cost: 0 }),
  } as unknown as ModelsService;
  const replicateService = {
    generateTextCompletionWithUsage: vi.fn(),
  };
  const promptBuilderService = {
    buildPrompt: vi.fn().mockResolvedValue({ input: { prompt: 'revise' } }),
  } as unknown as PromptBuilderService;

  const service = new ArticleTextGenerationService(
    platformSettingsService,
    modelsService,
    replicateService as unknown as ReplicateService,
    promptBuilderService,
  );

  return { service, replicateService };
}

describe('ArticleTextGenerationService.generateTextWithModel', () => {
  it('retries once when the model returns an empty completion and succeeds on the retry', async () => {
    const { service, replicateService } = createFixture();
    replicateService.generateTextCompletionWithUsage
      .mockResolvedValueOnce({ text: '' })
      .mockResolvedValueOnce({ text: 'Revised draft content' });

    const result = await service.generateTextWithModel(
      'google/gemini-4-hydrogen',
      'Revise this draft',
      'org-1',
    );

    expect(result.output).toBe('Revised draft content');
  });

  it('throws when both attempts return empty text', async () => {
    const { service, replicateService } = createFixture();
    replicateService.generateTextCompletionWithUsage
      .mockResolvedValueOnce({ text: '' })
      .mockResolvedValueOnce({ text: '' });

    await expect(
      service.generateTextWithModel(
        'google/gemini-4-hydrogen',
        'Revise this draft',
        'org-1',
      ),
    ).rejects.toThrow(
      'Failed to generate text with model: google/gemini-4-hydrogen',
    );
  });
});
