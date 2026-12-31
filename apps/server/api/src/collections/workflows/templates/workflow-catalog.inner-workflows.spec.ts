import { ARTICLE_HEADER_PROMPT_WORKFLOW_DEFINITION } from '@api/collections/articles/services/article-header-prompt-workflow-definition';
import {
  articleGenerationChildWorkflow,
  buildArticleGenerationWorkflowDefinition,
} from '@api/collections/articles/services/article-workflow-definitions';
import { createCatalogRunWorld } from '@api/collections/workflows/templates/catalog-run.world.testing';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const ARTICLE_WORKFLOWS = new Map(
  [
    buildArticleGenerationWorkflowDefinition(),
    articleGenerationChildWorkflow(),
    ARTICLE_HEADER_PROMPT_WORKFLOW_DEFINITION,
  ].map((definition) => [definition.canonicalId, definition]),
);

describe('the workflows a ready-made workflow starts', () => {
  let world: Awaited<ReturnType<typeof createCatalogRunWorld>>;
  beforeAll(async () => {
    world = await createCatalogRunWorld();
  });

  it.each(['library', 'uploaded', 'form', 'key'] as const)(
    'writes the weekly article about the topic, for the brand of the workflow: %s',
    async (from) => {
      const run = await world.start('weekly-article-batch', {
        from,
        inner: ARTICLE_WORKFLOWS,
        inputs: { topic: 'Why bread rises' },
      });

      expect(run.errors).toEqual([]);
      expect(run.status).toBe('completed');
      expect(run.innerRuns.map(({ workflowId }) => workflowId)).toEqual([
        'article.generation',
        'article.generation.one',
        ARTICLE_HEADER_PROMPT_WORKFLOW_DEFINITION.canonicalId,
      ]);
      expect(run.innerRuns[0].inputs).toMatchObject({
        brandId: 'brand-1',
        dto: { count: 1, prompt: 'Why bread rises', targetWordCount: 4000 },
      });
    },
  );
});
