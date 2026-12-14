import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { readIngredientMediaUrlWithFallback } from '@libs/media/media-url.util';

/** The column default every metadata row gets; it describes nothing. */
const METADATA_PLACEHOLDER_DESCRIPTION = 'Default Description';

function listedDescription(value: unknown): string | null {
  return typeof value === 'string' &&
    value &&
    value !== METADATA_PLACEHOLDER_DESCRIPTION
    ? value
    : null;
}

/**
 * How `get_assets` lists one Library asset: its media URL, labels and tags, and
 * what its generation stored, without metadata placeholders.
 */
export function toListedAsset(
  asset: IngredientDocument,
): Record<string, unknown> {
  const url = readIngredientMediaUrlWithFallback(asset) ?? null;
  return {
    category: asset.category,
    // The media projection recognises an ingredient by its `cdnUrl` key or a
    // string `url`. On a cloud deployment the computed `cdnUrl` is null, and an
    // upload has no external link to fall back to, so `url` alone left every
    // uploaded image unrecognised, unsigned and without a URL.
    cdnUrl: url,
    createdAt: asset.createdAt ?? null,
    description: listedDescription(asset.metadata?.description),
    folderId: asset.folderId ?? null,
    id: String(asset.id),
    label: asset.metadata?.label ?? null,
    origin: asset.origin ?? null,
    prompt: asset.generationPrompt ?? null,
    status: asset.status,
    tags: toListedTags(asset.tags),
    url,
    ...toListedGeneration(asset),
  };
}

/**
 * What the generation stored on the asset, under the names `get_job_status`
 * returns them: the structured prompt it sent, its progress and stage, and
 * why it failed. Each key is present only when stored, and the harness is cut
 * to its structured prompt so a page of assets stays small.
 */
function toListedGeneration(
  asset: IngredientDocument,
): Record<string, unknown> {
  const structuredPrompt = isRecord(asset.generationHarness)
    ? asset.generationHarness.structuredPrompt
    : undefined;
  return {
    ...(structuredPrompt ? { generationHarness: { structuredPrompt } } : {}),
    ...(asset.generationError
      ? { generationError: asset.generationError }
      : {}),
    ...(typeof asset.generationProgress === 'number'
      ? { generationProgress: asset.generationProgress }
      : {}),
    ...(asset.generationStage
      ? { generationStage: asset.generationStage }
      : {}),
  };
}

/** The id and label of each tag an asset carries, so an agent can filter by them. */
function toListedTags(value: unknown): Array<{ id: string; label: string }> {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((tag: unknown) => {
    if (typeof tag !== 'object' || tag === null) {
      return [];
    }
    const { id, label } = tag as { id?: unknown; label?: unknown };
    return typeof id === 'string' && typeof label === 'string'
      ? [{ id, label }]
      : [];
  });
}
