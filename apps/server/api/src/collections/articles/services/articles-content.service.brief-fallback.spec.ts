import type { GenerateArticlesDto } from '@api/collections/articles/dto/generate-articles.dto';
import { ArticlesContentService } from '@api/collections/articles/services/articles-content.service';
import { runtimeSettingsMock } from '@api-test/helpers/runtime-settings.mock';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('ArticlesContentService brand brief fallback', () => {
  const modelConfig = {
    generationModel: 'generation',
    reviewModel: 'review',
    updateModel: 'update',
  };
  const resolveTextBrief = vi.fn();
  let service: ArticlesContentService;

  beforeEach(() => {
    vi.clearAllMocks();
    const configService = {
      get: vi.fn().mockReturnValue(4096),
    } as unknown as ConfigService;
    service = new ArticlesContentService(
      runtimeSettingsMock(configService),
      {
        debug: vi.fn(),
        error: vi.fn(),
        log: vi.fn(),
        warn: vi.fn(),
      } as unknown as LoggerService,
      configService,
      {} as never,
      {} as never,
      {} as never,
      {
        getRenderedPrompt: vi.fn().mockResolvedValue('rendered prompt'),
        updateMetadata: vi.fn().mockResolvedValue(undefined),
      } as never,
      { findOne: vi.fn().mockResolvedValue({ id: 'brand_1' }) } as never,
      { findOne: vi.fn().mockResolvedValue(null) } as never,
      { resolveTextBrief } as never,
      undefined,
      {} as never,
    );
  });

  const prepare = () =>
    service.prepareGeneration(
      { count: 1, prompt: 'write about growth' } as GenerateArticlesDto,
      'user_1',
      'org_1',
      'brand_1',
      modelConfig,
    );

  it('writes the article from the default packs and carries the notice in its context', async () => {
    resolveTextBrief.mockResolvedValue({
      receipts: { brandOs: 'none', fallback: 'default_packs' },
    });

    const context = await prepare();

    expect(resolveTextBrief).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand_1',
        includeContentMemory: true,
        organizationId: 'org_1',
        userId: 'user_1',
      }),
    );
    expect(context.harnessContext).toMatchObject({
      notice: expect.stringContaining("Genfeed's default style"),
    });
  });

  it('carries no notice when the brand rules applied', async () => {
    resolveTextBrief.mockResolvedValue({ receipts: { brandOs: 'applied' } });

    const context = await prepare();

    expect(context.harnessContext).not.toHaveProperty('notice');
  });
});
