import {
  ArticleGenerationType,
  type GenerateArticlesDto,
} from '@api/collections/articles/dto/generate-articles.dto';
import { ArticleContentPersistenceService } from '@api/collections/articles/services/article-content-persistence.service';
import type { ArticleReviewService } from '@api/collections/articles/services/article-review.service';
import type { ArticleTextGenerationService } from '@api/collections/articles/services/article-text-generation.service';
import { ArticlesContentService } from '@api/collections/articles/services/articles-content.service';
import type { ArticleCreateFn } from '@api/collections/articles/services/articles-content.types';
import type { TagsService } from '@api/collections/tags/services/tags.service';
import type { TemplatesService } from '@api/collections/templates/services/templates.service';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { actionContractFor } from '@api/shared/testing/action-contract.fixture';
import { runtimeSettingsMock } from '@api-test/helpers/runtime-settings.mock';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { ArticleCategory, TagCategory } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Regression coverage for the #2870 follow-up: the model generates `tags`
 * (labels, not ids) and the create path used to silently drop them. Generated
 * labels must be resolved to Tag ids (org-scoped find-or-create) and passed to
 * the create function so createArticle can connect them.
 */
describe('ArticlesContentService generated tags', () => {
  const userId = 'user_1';
  const organizationId = 'org_1';
  const brandId = 'brand_1';

  const modelConfig = {
    generationModel: 'test-model',
    reviewModel: 'test-model',
    updateModel: 'test-model',
  };

  function makeService(params: {
    generationResponse: unknown;
    existingTagsByLabel?: Record<string, { id: string }>;
  }) {
    const logger = createMockLogger();

    const configService = asConfigService({
      get: vi.fn().mockReturnValue(4096),
    });

    const articleTextGenerationService = {
      runTextGenerationStep: vi
        .fn()
        .mockResolvedValue(JSON.stringify(params.generationResponse)),
    } as unknown as ArticleTextGenerationService;

    const articleReviewService = {
      reviewDraft: vi.fn().mockResolvedValue({
        charge: { amount: 0 },
        review: { issues: [], score: 10 },
      }),
      reviseDraft: vi.fn().mockImplementation(({ draft }) =>
        Promise.resolve({
          charge: { amount: 0 },
          updated: {
            content: draft.content,
            label: draft.label,
            summary: draft.summary,
          },
        }),
      ),
    } as unknown as ArticleReviewService;

    const templatesService = {
      getRenderedPrompt: vi.fn().mockResolvedValue('rendered prompt'),
      updateMetadata: vi.fn().mockResolvedValue(undefined),
    } as unknown as TemplatesService;

    const replicateService = {} as unknown as ReplicateService;

    let createdTagCount = 0;
    const tagsService = {
      create: vi.fn().mockImplementation(() => {
        createdTagCount += 1;
        return Promise.resolve({ id: `created-tag-${createdTagCount}` });
      }),
      findOne: vi.fn().mockImplementation((where: Record<string, unknown>) => {
        const label = (where.label as { equals: string }).equals;
        return Promise.resolve(params.existingTagsByLabel?.[label] ?? null);
      }),
      findOneSelect: delegateFindOneSelect(),
    } as unknown as TagsService;

    const articleContentPersistenceService =
      new ArticleContentPersistenceService(logger, tagsService);

    const service = new ArticlesContentService(
      runtimeSettingsMock(configService),
      logger,
      configService,
      articleTextGenerationService,
      articleReviewService,
      articleContentPersistenceService,
      templatesService,
      undefined,
      undefined,
      undefined,
      undefined,
      replicateService,
    );

    const createArticleFn = vi.fn().mockResolvedValue({ id: 'article_1' });

    return { createArticleFn, service, tagsService };
  }

  /**
   * Drives the action-backed generation pipeline end to end. Article generation
   * is no longer a single service method — each stage is its own workflow
   * action, so the tag-resolution contract is exercised by running the stages
   * in the order the workflow graph wires them.
   */
  async function runGenerationPipeline(
    service: ArticlesContentService,
    generateDto: GenerateArticlesDto,
    createArticleFn: ArticleCreateFn,
  ): Promise<void> {
    const context = await service.prepareGeneration(
      generateDto,
      userId,
      organizationId,
      brandId,
      modelConfig,
    );
    const { items } = await service.generateDrafts(context);
    for (const item of items) {
      const reviewed = await service.reviewDraft(item);
      const revised = await service.reviseDraft(reviewed);
      await service.persistDraft(revised, createArticleFn);
    }
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['null tags', null],
    ['a non-string tag', ['Growth', 7, null]],
  ])('keeps drafts with %s within the contract', async (_label, tags) => {
    const { service } = makeService({
      generationResponse: {
        articles: [{ content: 'Body', label: 'Draft', tags: tags as never }],
      },
    });
    const context = await service.prepareGeneration(
      { count: 1, prompt: 'Launch' } as GenerateArticlesDto,
      userId,
      organizationId,
      brandId,
      modelConfig,
    );

    actionContractFor('article.generation.generate-drafts').validateOutput(
      await service.generateDrafts(context),
    );
  });

  it('resolves generated tag labels to ids and passes them to the create payload', async () => {
    const { createArticleFn, service, tagsService } = makeService({
      existingTagsByLabel: { Growth: { id: 'existing-tag-1' } },
      generationResponse: {
        articles: [
          {
            content: '<p>Body</p>',
            label: 'Generated article',
            slug: 'generated-article',
            summary: 'Summary',
            tags: ['Growth', 'AI', 'AI', '  '],
          },
        ],
      },
    });

    await runGenerationPipeline(
      service,
      { count: 1, prompt: 'write about growth' } as GenerateArticlesDto,
      createArticleFn,
    );

    // 'Growth' resolves to the existing tag; 'AI' is deduped and created once;
    // the blank entry is dropped.
    expect(tagsService.create).toHaveBeenCalledTimes(1);
    expect(tagsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId,
        category: TagCategory.ARTICLE,
        label: 'AI',
        organizationId,
        userId,
      }),
    );

    expect(createArticleFn).toHaveBeenCalledWith(
      expect.objectContaining({
        label: 'Generated article',
        tags: ['existing-tag-1', 'created-tag-1'],
      }),
      userId,
      organizationId,
      brandId,
    );
  });

  it('omits tags from the payload when generation returns none', async () => {
    const { createArticleFn, service, tagsService } = makeService({
      generationResponse: {
        articles: [
          {
            content: '<p>Body</p>',
            label: 'Generated article',
            slug: 'generated-article',
            summary: 'Summary',
          },
        ],
      },
    });

    await runGenerationPipeline(
      service,
      { count: 1, prompt: 'write about growth' } as GenerateArticlesDto,
      createArticleFn,
    );

    expect(tagsService.findOne).not.toHaveBeenCalled();
    const payload = createArticleFn.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.tags).toBeUndefined();
  });

  it('still creates the article when tag resolution fails', async () => {
    const { createArticleFn, service, tagsService } = makeService({
      generationResponse: {
        articles: [
          {
            content: '<p>Body</p>',
            label: 'Generated article',
            slug: 'generated-article',
            summary: 'Summary',
            tags: ['AI'],
          },
        ],
      },
    });
    vi.mocked(tagsService.findOne).mockRejectedValue(new Error('db down'));

    await runGenerationPipeline(
      service,
      { count: 1, prompt: 'write about growth' } as GenerateArticlesDto,
      createArticleFn,
    );

    expect(createArticleFn).toHaveBeenCalledTimes(1);
    const payload = createArticleFn.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.tags).toBeUndefined();
  });

  it('resolves generated tag labels on the X-article path', async () => {
    const { createArticleFn, service, tagsService } = makeService({
      existingTagsByLabel: { Growth: { id: 'existing-tag-1' } },
      generationResponse: {
        sections: [{ content: '<p>Body</p>', heading: 'One' }],
        slug: 'x-title',
        summary: 'Summary',
        tags: ['Growth', 'AI'],
        title: 'X Title',
      },
    });

    await runGenerationPipeline(
      service,
      {
        prompt: 'write a long brief',
        type: ArticleGenerationType.X_ARTICLE,
      } as GenerateArticlesDto,
      createArticleFn,
    );

    expect(tagsService.create).toHaveBeenCalledTimes(1);
    expect(tagsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId,
        category: TagCategory.ARTICLE,
        label: 'AI',
        organizationId,
        userId,
      }),
    );
    expect(createArticleFn).toHaveBeenCalledWith(
      expect.objectContaining({
        category: ArticleCategory.X_ARTICLE,
        tags: ['existing-tag-1', 'created-tag-1'],
      }),
      userId,
      organizationId,
      brandId,
    );
  });
});
