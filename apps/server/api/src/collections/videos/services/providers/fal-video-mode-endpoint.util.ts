import { getFalEndpointFromModelKey } from '@api/collections/models/utils/model-key.util';
import {
  isMuseVideo2SubEndpoint,
  MUSE_VIDEO_2_TEXT_ENDPOINT,
} from '@api/collections/videos/services/muse-video-reference-evidence.util';
import {
  MODEL_KEYS,
  UNIFIED_MODEL_CATALOG,
} from '@genfeedai/contracts/constants';

/** Text models that move to their image endpoint when given a first frame. */
const FIRST_FRAME_TEXT_ENDPOINTS: readonly string[] = [
  getFalEndpointFromModelKey(MODEL_KEYS.FAL_HEYGEN_VIDEO),
  getFalEndpointFromModelKey(MODEL_KEYS.FAL_MINIMAX_H3_MAX),
];

const GEMINI_OMNI_FLASH_TEXT_ENDPOINT = UNIFIED_MODEL_CATALOG.find(
  ({ key }) => key === MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH,
)?.endpoint;
/** Where one image, or several, move the model. fal charges the text rate there. */
const GEMINI_OMNI_FLASH_IMAGE_ENDPOINTS: readonly (string | undefined)[] = [
  '/image-to-video',
  '/reference-to-video',
].map((mode) =>
  GEMINI_OMNI_FLASH_TEXT_ENDPOINT?.replace('/text-to-video', mode),
);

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
