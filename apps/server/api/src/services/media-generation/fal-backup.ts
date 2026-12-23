import { MODEL_KEYS } from '@genfeedai/contracts/constants';

interface FalBackupRequest {
  endpoint: string;
  input: Record<string, unknown>;
}

/** The picture models fal also runs; drawing from source pictures is its `/edit`. */
const PICTURE_ENDPOINTS: Record<string, string> = {
  [MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3]: 'google/nano-banana-3',
  [MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO]: 'fal-ai/nano-banana-pro',
};

/** fal refuses a Kling 4.0 Flash clip shorter than this. */
const MIN_CLIP_SECONDS = 3;

/**
 * The same model at fal, for the work Replicate refuses when our account there
 * has no credit. Null when fal cannot make the same output.
 */
export function falBackupRequest(
  model: string,
  input: Record<string, unknown>,
): FalBackupRequest | null {
  switch (model) {
    case MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3:
    case MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO: {
      const sources = input.image_input;
      return {
        endpoint: `${PICTURE_ENDPOINTS[model]}${sources ? '/edit' : ''}`,
        input: {
          // fal's "auto" follows the source picture.
          aspect_ratio:
            input.aspect_ratio === 'match_input_image'
              ? 'auto'
              : input.aspect_ratio,
          output_format: input.output_format === 'jpg' ? 'jpeg' : 'png',
          prompt: input.prompt,
          resolution: input.resolution,
          ...(sources ? { image_urls: sources } : {}),
        },
      };
    }
    case MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH:
      if (!input.start_image || Number(input.duration) < MIN_CLIP_SECONDS)
        return null;
      return {
        endpoint: 'kling/v4/flash/image-to-video',
        input: {
          duration: input.duration,
          prompt: input.prompt,
          start_image_url: input.start_image,
        },
      };
    default:
      return null;
  }
}
