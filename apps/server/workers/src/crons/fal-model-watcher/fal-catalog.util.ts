import { ModelCategory } from '@genfeedai/contracts';
import { PROVIDER_ENDPOINT_DATA_ERRORS } from '@genfeedai/pricing';
import type { IFalModel } from '@workers/interfaces/model-discovery.interface';

/** Days a fal endpoint counts as new after its last update. */
const FAL_NEW_MODEL_WINDOW_DAYS = 7;

/**
 * The fal categories the platform can run, and the registry category each one
 * becomes. Every other fal category (training, 3D, speech, LLMs, vision) is not
 * drafted: no generation path serves it, so an approved draft could never run.
 */
export const FAL_DISCOVERY_CATEGORIES: Readonly<Record<string, ModelCategory>> =
  {
    'image-to-image': ModelCategory.IMAGE_EDIT,
    'image-to-video': ModelCategory.VIDEO,
    'text-to-image': ModelCategory.IMAGE,
    'text-to-video': ModelCategory.VIDEO,
    'video-to-video': ModelCategory.VIDEO_EDIT,
  };

export interface FalCatalogEntry {
  category: ModelCategory;
  description: string;
  endpoint: string;
  label: string;
  sourceUrl: string;
}

const DAY_MS = 86_400_000;

/**
 * The active fal endpoints in a supported category that fal updated in the last
 * week. Fal's list has no creation date, so "new" is "recently updated and not
 * yet in the registry"; the caller removes what the registry already holds.
 */
export function parseFalCatalog(
  models: readonly IFalModel[],
  now: Date,
): FalCatalogEntry[] {
  const cutoff = now.getTime() - FAL_NEW_MODEL_WINDOW_DAYS * DAY_MS;
  const seen = new Set<string>();
  const entries: FalCatalogEntry[] = [];
  for (const model of models) {
    const metadata = model.metadata;
    const category = FAL_DISCOVERY_CATEGORIES[metadata?.category ?? ''];
    const updatedAt = Date.parse(metadata?.updated_at ?? '');
    if (
      !category ||
      !model.endpoint_id ||
      seen.has(model.endpoint_id) ||
      Object.hasOwn(PROVIDER_ENDPOINT_DATA_ERRORS, model.endpoint_id) ||
      (metadata?.status !== undefined && metadata.status !== 'active') ||
      !Number.isFinite(updatedAt) ||
      updatedAt < cutoff
    )
      continue;
    seen.add(model.endpoint_id);
    entries.push({
      category,
      description:
        metadata?.description?.trim() ||
        `${model.endpoint_id} on fal. Discovered from the fal model list; pending manual review.`,
      endpoint: model.endpoint_id,
      label: metadata?.display_name?.trim() || model.endpoint_id,
      sourceUrl:
        metadata?.model_url ?? `https://fal.ai/models/${model.endpoint_id}`,
    });
  }
  return entries;
}
