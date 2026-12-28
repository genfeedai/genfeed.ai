import { MODEL_KEYS } from './model-keys.constant';

export const FAL_FLUX_LORA_ENDPOINT = 'fal-ai/flux-lora';
export const FAL_MINIMAX_LIVE_ENDPOINT = 'fal-ai/minimax/video-01-live';

/**
 * The Replicate model that is the same as a fal endpoint Genfeed calls
 * directly, for work fal refuses because our account there has no credit.
 */
export const REPLICATE_BACKUP_MODELS = {
  [MODEL_KEYS.FAL_FLUX_DEV]: 'black-forest-labs/flux-dev',
  [FAL_FLUX_LORA_ENDPOINT]: 'black-forest-labs/flux-dev-lora',
  [FAL_MINIMAX_LIVE_ENDPOINT]: 'minimax/video-01-live',
} as const;
