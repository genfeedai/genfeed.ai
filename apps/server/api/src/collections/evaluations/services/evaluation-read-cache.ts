import type { EvaluationDocument } from '@api/collections/evaluations/schemas/evaluation.schema';
import type { CacheService } from '@api/services/cache/cache.service';
import { IngredientCategory } from '@genfeedai/contracts';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';

/** Cached reads that show the evaluation of each kind of content. */
const CONTENT_CACHE_TAGS = new Map<string, string[]>([
  [IngredientCategory.IMAGE, ['images', 'ingredients']],
  [IngredientCategory.VIDEO, ['videos', 'ingredients']],
  ['article', ['articles']],
  ['post', ['posts']],
]);

export const invalidateEvaluatedContentReads = traced(
  'invalidateEvaluatedContentReads',
  async (
    cache: Pick<CacheService, 'invalidateByTags'>,
    logger: Pick<LoggerService, 'error'>,
    evaluation: Pick<
      EvaluationDocument,
      'contentId' | 'contentType' | 'id' | 'organizationId'
    >,
  ): Promise<void> => {
    const { contentId, contentType, id, organizationId } = evaluation;
    const tags = CONTENT_CACHE_TAGS.get(contentType ?? '');
    if (!contentId || !tags) return;
    try {
      await cache.invalidateByTags(tags);
    } catch (error: unknown) {
      logger.error('Failed to invalidate persisted evaluation content reads', {
        contentId,
        contentType,
        error,
        evaluationId: id,
        organizationId,
      });
    }
  },
);
