import { getFalEndpointFromModelKey } from '@api/collections/models/utils/model-key.util';
import {
  isMuseVideo2SubEndpoint,
  MUSE_VIDEO_2_TEXT_ENDPOINT,
} from '@api/collections/videos/services/muse-video-reference-evidence.util';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';

/** Text models that move to their image endpoint when given a first frame. */
const FIRST_FRAME_ENDPOINTS: ReadonlyMap<string, string> = new Map(
  [MODEL_KEYS.FAL_HEYGEN_VIDEO, MODEL_KEYS.FAL_MINIMAX_H3_MAX].map((key) => {
    const endpoint = getFalEndpointFromModelKey(key);
    return [endpoint, endpoint.replace('/text-to-video', '/image-to-video')];
  }),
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
    FIRST_FRAME_ENDPOINTS.get(reviewedEndpoint) === targetEndpoint ||
    (reviewedEndpoint === MUSE_VIDEO_2_TEXT_ENDPOINT &&
      isMuseVideo2SubEndpoint(targetEndpoint))
  );
}
