import { MODEL_KEYS } from './model-keys.constant';

/**
 * The fal endpoint that runs the same model as a Replicate key, for work
 * Replicate refuses because our account there has no credit. The picture models
 * draw from source pictures at `<endpoint>/edit`.
 */
export const FAL_BACKUP_ENDPOINTS = {
  [MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3]: 'google/nano-banana-3',
  [MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO]: 'fal-ai/nano-banana-pro',
  [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH]:
    'kling/v4/flash/image-to-video',
} as const;
