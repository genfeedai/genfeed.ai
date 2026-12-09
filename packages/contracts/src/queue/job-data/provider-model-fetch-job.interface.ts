import type { ModelCategory } from '../../enums/model.enum';

/**
 * On-demand task on `PLATFORM_SCHEDULE_QUEUE`: read one provider model by its
 * endpoint and record it as a pending registry row, so an operator can
 * approve a model the day it launches instead of waiting for a watcher.
 */
export const PROVIDER_MODEL_FETCH_TASK = 'provider-model-fetch';

export const PROVIDER_MODEL_FETCH_PROVIDERS = ['fal', 'replicate'] as const;

export type ProviderModelFetchProvider =
  (typeof PROVIDER_MODEL_FETCH_PROVIDERS)[number];

export interface ProviderModelFetchJobData {
  /** The category the row is filed under; the provider does not say it. */
  category: ModelCategory;
  /** `owner/name` on Replicate, the endpoint id on fal. */
  endpoint: string;
  provider: ProviderModelFetchProvider;
}
