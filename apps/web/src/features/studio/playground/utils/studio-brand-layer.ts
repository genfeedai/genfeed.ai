import { IngredientStatus } from '@genfeedai/contracts';
import type { GenerationBrandLayerReceipt } from '@genfeedai/contracts/interfaces';
import type { StudioPlaygroundJob } from '@/features/studio/playground/types';

export const STUDIO_BRAND_LAYER_POLL_MS = 4_000;

/** A layer still unfinished after this long is not worth polling for. */
export const STUDIO_BRAND_LAYER_POLL_WINDOW_MS = 5 * 60_000;

export type StudioBrandLayerProblem = NonNullable<
  GenerationBrandLayerReceipt['reason']
>;

/**
 * The branded copy is made after the clean picture is delivered, so a finished
 * picture can still have its logo or headline on the way.
 */
export function isAwaitingBrandedCopy(
  { createdAt, ingredient }: StudioPlaygroundJob,
  now: number,
): boolean {
  const status = ingredient?.generationHarness?.brandLayer?.status;
  if (
    ingredient?.status !== IngredientStatus.GENERATED ||
    (status !== 'pending' && status !== 'applying')
  )
    return false;
  const updatedAt = Date.parse(String(ingredient.updatedAt));
  const since = Number.isNaN(updatedAt) ? createdAt : updatedAt;
  return now - since < STUDIO_BRAND_LAYER_POLL_WINDOW_MS;
}

/**
 * What went wrong with a picture's logo or headline, if anything did. A copy
 * can be applied and still lack its logo when the brand has none.
 */
export function getBrandLayerProblem({
  ingredient,
}: StudioPlaygroundJob): StudioBrandLayerProblem | null {
  const layer = ingredient?.generationHarness?.brandLayer;
  if (!layer) return null;
  if (layer.reason) return layer.reason;
  return layer.status === 'failed' ? 'render_failed' : null;
}
