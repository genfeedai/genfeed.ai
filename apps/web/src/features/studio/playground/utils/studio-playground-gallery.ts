import { IngredientCategory } from '@genfeedai/contracts';
import { MAX_PAGE_SIZE } from '@genfeedai/contracts/constants';
import type { StudioPlaygroundJob } from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import { isAvatarSourceImageIngredient } from '@genfeedai/helpers/media/ingredient-type.helper';
import type { Ingredient } from '@genfeedai/models/content/ingredient.model';
import type { IngredientsService } from '@services/content/ingredients.service';
import {
  getStudioPlaygroundTypeConfig,
  STUDIO_PLAYGROUND_TYPES,
} from '@/features/studio/playground/utils/studio-playground-types';
import type { StudioPlaygroundFilter } from '@/features/studio/props/studio-playground.props';

/** Recent-result capacity retained per output category. */
export const STUDIO_GALLERY_PAGE_SIZE = 24;

/** Relationships are only the persisted identities already loaded in this gallery. */
export function resolveFocusedStudioJobs(
  selected: StudioPlaygroundJob,
  jobs: readonly StudioPlaygroundJob[],
) {
  const available = jobs.filter((job) => !job.ingredient?.isDeleted);
  const sourceId = selected.ingredientId ?? selected.id;
  const parentId = selected.parentId ?? selected.ingredient?.parentId;
  const related = available.filter((job) => {
    const id = job.ingredientId ?? job.id;
    const parent = job.parentId ?? job.ingredient?.parentId;
    return (
      job.id === selected.id ||
      Boolean(selected.runId && job.runId === selected.runId) ||
      parent === sourceId ||
      Boolean(parentId && (id === parentId || parent === parentId))
    );
  });
  const relatedIds = new Set(related.map((job) => job.id));
  return {
    related,
    recent: available.filter((job) => !relatedIds.has(job.id)).slice(0, 12),
  };
}

export type { StudioPlaygroundFilter };

export function resolveStudioGalleryCategories(
  filter: StudioPlaygroundFilter,
): readonly IngredientCategory[] {
  if (filter === 'all') {
    return Array.from(
      new Set([
        ...STUDIO_PLAYGROUND_TYPES.map(
          (type) => getStudioPlaygroundTypeConfig(type).ingredientCategory,
        ),
        IngredientCategory.GIF,
      ]),
    );
  }

  return [getStudioPlaygroundTypeConfig(filter).ingredientCategory];
}

const GALLERY_HANDLED_STATUSES = [408, 429, 500, 502, 503, 504] as const;

/**
 * Brand-scoped, newest-first query for one output category.
 * The All filter must not multiply 24 by the category count: that request
 * asked for 120 rows and the API rejects limits above 100. Pass one category
 * so every request stays at {@link STUDIO_GALLERY_PAGE_SIZE}.
 */
export function buildStudioGalleryQuery(
  brandId: string,
  filter: StudioPlaygroundFilter,
  limit: number = STUDIO_GALLERY_PAGE_SIZE,
  category?: IngredientCategory,
): Record<string, unknown> {
  const categories = category
    ? [category]
    : resolveStudioGalleryCategories(filter);
  const query: Record<string, unknown> = {
    categories,
    limit: Math.min(MAX_PAGE_SIZE, limit),
    paging: 'cursor',
    sort: 'createdAt: -1',
  };

  if (brandId) {
    query.brandId = brandId;
  }

  return query;
}

/**
 * Request one page per category to stay within the API page limit.
 */
export async function loadStudioGalleryIngredients(
  service: Pick<IngredientsService, 'findAllPage'>,
  brandId: string,
  filter: StudioPlaygroundFilter,
  signal: AbortSignal,
): Promise<Ingredient[]> {
  if (!brandId) return [];
  const categories = resolveStudioGalleryCategories(filter);
  signal.throwIfAborted();
  // These independent reads are bounded to the persisted categories.
  // Publish only after every page succeeds, in category order, so a failure
  // cannot expose partial history and network timing cannot affect deduping.
  const results = await Promise.all(
    categories.map((category) => {
      const query = buildStudioGalleryQuery(
        brandId,
        filter,
        STUDIO_GALLERY_PAGE_SIZE,
        category,
      );
      return service.findAllPage({ ...query, page: 1 }, signal, {
        handledErrorStatuses: [...GALLERY_HANDLED_STATUSES],
      });
    }),
  );
  signal.throwIfAborted();
  const collected = new Map<string, Ingredient>();
  for (const result of results) {
    for (const ingredient of result.items.slice(0, STUDIO_GALLERY_PAGE_SIZE))
      if (!isAvatarSourceImageIngredient(ingredient))
        collected.set(ingredient.id, ingredient);
  }
  return [...collected.values()].slice(
    0,
    STUDIO_GALLERY_PAGE_SIZE * categories.length,
  );
}
