import {
  FLUX_3,
  type ModelPrices,
  modelPricesFromCatalog,
  NO_MODEL_PRICES,
} from '@data/model-prices';
import { modelSlugFromKey } from '@genfeedai/contracts/constants';
import { getPublicModels } from '@public/models/models-loader';
import { EnvironmentService } from '@services/core/environment.service';
import { cache } from 'react';

/** The margin in force, which only the model detail endpoint states. */
async function getMarginMultiplier(): Promise<number | null> {
  try {
    const response = await fetch(
      `${EnvironmentService.apiEndpoint}/public/models/${modelSlugFromKey(FLUX_3)}`,
      { next: { revalidate: 600 } },
    );
    if (!response.ok) return null;
    const { marginMultiplier } = (await response.json()) as {
      marginMultiplier?: unknown;
    };
    return typeof marginMultiplier === 'number' && marginMultiplier >= 1
      ? marginMultiplier
      : null;
  } catch {
    return null;
  }
}

/**
 * Prices for a page that regenerates on a timer. When the API does not answer,
 * a live site throws: Next.js then keeps serving the last page it made and
 * tries again later. A build has no last page, so it renders without numbers
 * and the first regeneration fills them in.
 */
export const getModelPrices = cache(async (): Promise<ModelPrices> => {
  const [models, marginMultiplier] = await Promise.all([
    getPublicModels(),
    getMarginMultiplier(),
  ]);
  if (models !== null) return modelPricesFromCatalog(models, marginMultiplier);
  if (
    process.env.NODE_ENV === 'production' &&
    process.env.NEXT_PHASE !== 'phase-production-build'
  ) {
    throw new Error('The model catalog did not answer; keeping the last page.');
  }
  return NO_MODEL_PRICES;
});
