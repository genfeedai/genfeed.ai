import {
  type ModelPrices,
  modelPricesFromCatalog,
  NO_MODEL_PRICES,
} from '@data/model-prices';
import { getPublicModels } from '@public/models/models-loader';
import { cache } from 'react';

/**
 * Prices for a page that regenerates on a timer. When the API does not answer,
 * a live site throws: Next.js then keeps serving the last page it made and
 * tries again later. A build has no last page, so it renders without numbers
 * and the first regeneration fills them in.
 */
export const getModelPrices = cache(async (): Promise<ModelPrices> => {
  const models = await getPublicModels();
  if (models !== null) return modelPricesFromCatalog(models);
  if (
    process.env.NODE_ENV === 'production' &&
    process.env.NEXT_PHASE !== 'phase-production-build'
  ) {
    throw new Error('The model catalog did not answer; keeping the last page.');
  }
  return NO_MODEL_PRICES;
});
