import {
  ArticleGenerationType,
  type GenerateArticlesDto,
} from '@api/collections/articles/dto/generate-articles.dto';
import { ArticleContentPersistenceService } from '@api/collections/articles/services/article-content-persistence.service';
import { ArticleReviewService } from '@api/collections/articles/services/article-review.service';
import { ArticleTextGenerationService } from '@api/collections/articles/services/article-text-generation.service';
import { ArticlesContentService } from '@api/collections/articles/services/articles-content.service';
import type { ArticleCreateFn } from '@api/collections/articles/services/articles-content.types';
import { ModelsService } from '@api/collections/models/services/models.service';
import { TagsService } from '@api/collections/tags/services/tags.service';
import { TemplatesService } from '@api/collections/templates/services/templates.service';
import { DEFAULT_MINI_TEXT_MODEL } from '@api/constants/default-mini-text-model.constant';
import { DEFAULT_TEXT_MODEL } from '@api/constants/default-text-model.constant';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { CrunPromptBuilder } from '@api/services/prompt-builder/builders/crun-prompt.builder';
import { ReplicatePromptBuilder } from '@api/services/prompt-builder/builders/replicate-prompt.builder';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { actionContractFor } from '@api/shared/testing/action-contract.fixture';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { runtimeSettingsMock } from '@api-test/helpers/runtime-settings.mock';
import {
  ArticleCategory,
  PromptTemplateKey,
  TagCategory,
} from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const USER = 'user_1';
const ORG = 'org_1';
const BRAND = 'brand_1';

const MODELS = {
  generationModel: DEFAULT_TEXT_MODEL,
  reviewModel: DEFAULT_MINI_TEXT_MODEL,
  updateModel: DEFAULT_MINI_TEXT_MODEL,
};

const CLEAN_REVIEW = JSON.stringify({ issues: [], score: 95 });

const article = (values: Row = {}) => ({
  articles: [
    {
      content: '<p>Body</p>',
      label: 'Generated article',
      slug: 'generated-article',
      summary: 'Summary',
      ...values,
    },
  ],
});

/**
 * The real generation, review, persistence, tag and template services on
 * in-memory tables. The text provider answers with what each test gives it.
 */
function createWorld(generated: unknown) {
  const tables = createInMemoryTables();
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      onQuery: (statement) => {
        if (tagStore.isDown && statement.startsWith('tag.')) {
          throw new Error('db down');
        }
      },
    }) as object,
  );
  const tagStore = { isDown: false };
  const logger = createMockLogger();
  const config = asConfigService({ get: () => 4096 });
  for (const key of [
    PromptTemplateKey.ARTICLE_GENERATE,
    PromptTemplateKey.X_ARTICLE_GENERATE,
  ]) {
    tables.insert('template', {
      content: 'Write about {{prompt}}',
      isActive: true,
      key,
      organizationId: null,
      purpose: 'prompt',
    });
  }
  for (const key of new Set(Object.values(MODELS))) {
    tables.insert('model', { cost: 1, isActive: true, key });
  }

  const replicate = {
    generateTextCompletionWithUsage: async (model: string) => ({
      text:
        model === MODELS.generationModel
          ? JSON.stringify(generated)
          : CLEAN_REVIEW,
    }),
  } as unknown as ReplicateService;
  const templates = new TemplatesService(
    prisma,
    {} as never,
    {} as never,
    logger,
    {} as never,
    replicate,
  );
  const settings = runtimeSettingsMock(config);
  const text = new ArticleTextGenerationService(
    settings,
    new ModelsService(prisma, logger),
    replicate,
    new PromptBuilderService(
      logger,
      templates,
      new ReplicatePromptBuilder(config),
      new CrunPromptBuilder(),
    ),
  );
  const service = new ArticlesContentService(
    settings,
    logger,
    config,
    text,
    new ArticleReviewService(text),
    new ArticleContentPersistenceService(
      logger,
      new TagsService(prisma, logger),
    ),
    templates,
    undefined,
    undefined,
    undefined,
    undefined,
    replicate,
  );

  /** What was handed to article creation. */
  const articles: {
    brandId: string;
    organizationId: string;
    payload: Row;
    userId: string;
  }[] = [];
  const createArticle = (async (
    payload: Row,
    userId: string,
    organizationId: string,
    brandId: string,
  ) => {
    articles.push({ brandId, organizationId, payload, userId });
    return { id: `article-${articles.length}` };
  }) as unknown as ArticleCreateFn;

  const prepare = (dto: Partial<GenerateArticlesDto> = {}) =>
    service.prepareGeneration(
      { count: 1, prompt: 'write about growth', ...dto } as GenerateArticlesDto,
      USER,
      ORG,
      BRAND,
      MODELS,
    );

  return {
    addTag: (label: string, values: Row = {}) =>
      tables.insert('tag', { label, organizationId: ORG, ...values }),
    articles,
    prepare,
    /** Runs the stages in the order the workflow graph wires them. */
    run: async (dto: Partial<GenerateArticlesDto> = {}) => {
      const { items } = await service.generateDrafts(await prepare(dto));
      for (const item of items) {
        const reviewed = await service.reviewDraft(item);
        const revised = await service.reviseDraft(reviewed);
        await service.persistDraft(revised, createArticle);
      }
    },
    service,
    tagStore,
    tags: () => tables.table('tag'),
  };
}

describe('ArticlesContentService generated tags', () => {
  it.each([
    ['null tags', null],
    ['a non-string tag', ['Growth', 7, null]],
  ])('keeps drafts with %s within the step contract', async (_name, tags) => {
    const world = createWorld(article({ tags }));

    const drafts = await world.service.generateDrafts(await world.prepare());

    expect(() =>
      actionContractFor('article.generation.generate-drafts').validateOutput(
        drafts,
      ),
    ).not.toThrow();
    expect(drafts.items[0].draft.tags).toEqual(
      tags === null ? undefined : ['Growth'],
    );
  });

  it('connects an existing tag and creates each new label once', async () => {
    const world = createWorld(article({ tags: ['growth', 'AI', 'AI', '  '] }));
    const existing = world.addTag('Growth');

    await world.run();

    const [, created] = world.tags();
    expect(world.tags()).toHaveLength(2);
    expect(created).toMatchObject({
      brandId: BRAND,
      category: TagCategory.ARTICLE,
      label: 'AI',
      organizationId: ORG,
      userId: USER,
    });
    expect(world.articles).toEqual([
      {
        brandId: BRAND,
        organizationId: ORG,
        payload: expect.objectContaining({
          label: 'Generated article',
          tags: [existing.id, created.id],
        }),
        userId: USER,
      },
    ]);
  });

  it('never connects a tag of another organization or a deleted one', async () => {
    const world = createWorld(article({ tags: ['Growth', 'AI'] }));
    const theirs = world.addTag('Growth', { organizationId: 'org_2' });
    const deleted = world.addTag('AI', { isDeleted: true });

    await world.run();

    const [connected] = world.articles.map(({ payload }) => payload.tags);
    expect(connected).toHaveLength(2);
    expect(connected).not.toContain(theirs.id);
    expect(connected).not.toContain(deleted.id);
  });

  it('leaves tags out of the article when generation returns none', async () => {
    const world = createWorld(article());

    await world.run();

    expect(world.articles[0].payload.tags).toBeUndefined();
    expect(world.tags()).toEqual([]);
  });

  it('still creates the article when the tags cannot be resolved', async () => {
    const world = createWorld(article({ tags: ['AI'] }));
    world.tagStore.isDown = true;

    await world.run();

    expect(world.articles).toHaveLength(1);
    expect(world.articles[0].payload.tags).toBeUndefined();
  });

  it('connects the generated tags of an X article', async () => {
    const world = createWorld({
      sections: [{ content: '<p>Body</p>', heading: 'One' }],
      slug: 'x-title',
      summary: 'Summary',
      tags: ['Growth', 'AI'],
      title: 'X Title',
    });
    const existing = world.addTag('Growth');

    await world.run({ type: ArticleGenerationType.X_ARTICLE });

    expect(world.articles[0].payload).toMatchObject({
      category: ArticleCategory.X_ARTICLE,
      tags: [existing.id, world.tags()[1].id],
    });
  });
});
