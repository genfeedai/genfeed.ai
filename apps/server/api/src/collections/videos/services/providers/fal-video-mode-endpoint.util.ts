import { getFalEndpointFromModelKey } from '@api/collections/models/utils/model-key.util';
import {
  isMuseVideo2SubEndpoint,
  MUSE_VIDEO_2_TEXT_ENDPOINT,
} from '@api/collections/videos/services/muse-video-reference-evidence.util';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';

/** Text models that move to their image endpoint when given a first frame. */
const FIRST_FRAME_TEXT_ENDPOINTS: readonly string[] = [
  getFalEndpointFromModelKey(MODEL_KEYS.FAL_HEYGEN_VIDEO),
  getFalEndpointFromModelKey(MODEL_KEYS.FAL_MINIMAX_H3_MAX),
];

const GEMINI_OMNI_FLASH_TEXT_ENDPOINT =
  'google/gemini-omni-flash/v1.2/text-to-video';
/** Where one image, or several, move the model. fal charges the text rate there. */
const GEMINI_OMNI_FLASH_IMAGE_ENDPOINTS: readonly string[] = [
  'google/gemini-omni-flash/v1.2/image-to-video',
  'google/gemini-omni-flash/v1.2/reference-to-video',
];

/**
 * Whether a reviewed fal video contract covers the endpoint a request is sent
 * to. fal splits some models by mode, and the catalog reviews and prices them
 * once, under the text endpoint. Any other endpoint must match exactly.
 */
export function isReviewedFalVideoTarget(
  reviewedEndpoint: string,
  targetEndpoint: string,
): boolean {
  return (
    targetEndpoint === reviewedEndpoint ||
    (FIRST_FRAME_TEXT_ENDPOINTS.includes(reviewedEndpoint) &&
      targetEndpoint ===
        reviewedEndpoint.replace('/text-to-video', '/image-to-video')) ||
    (reviewedEndpoint === GEMINI_OMNI_FLASH_TEXT_ENDPOINT &&
      GEMINI_OMNI_FLASH_IMAGE_ENDPOINTS.includes(targetEndpoint)) ||
    (reviewedEndpoint === MUSE_VIDEO_2_TEXT_ENDPOINT &&
      isMuseVideo2SubEndpoint(targetEndpoint))
  );
}
