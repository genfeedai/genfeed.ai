import { getFalEndpointFromModelKey } from '@api/collections/models/utils/model-key.util';
import {
  isMuseVideo2SubEndpoint,
  MUSE_VIDEO_2_TEXT_ENDPOINT,
} from '@api/collections/videos/services/muse-video-reference-evidence.util';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';

const toImageEndpoint = (textEndpoint: string): string =>
  textEndpoint.replace('/text-to-video', '/image-to-video');

export const MINIMAX_H3_MAX_TEXT_ENDPOINT = getFalEndpointFromModelKey(
  MODEL_KEYS.FAL_MINIMAX_H3_MAX,
);
export const MINIMAX_H3_MAX_IMAGE_ENDPOINT = toImageEndpoint(
  MINIMAX_H3_MAX_TEXT_ENDPOINT,
);
export const HEYGEN_VIDEO_TEXT_ENDPOINT = getFalEndpointFromModelKey(
  MODEL_KEYS.FAL_HEYGEN_VIDEO,
);
export const HEYGEN_VIDEO_IMAGE_ENDPOINT = toImageEndpoint(
  HEYGEN_VIDEO_TEXT_ENDPOINT,
);

/** The image endpoint each text model moves to when it is given a first frame. */
const FIRST_FRAME_ENDPOINTS: ReadonlyMap<string, string> = new Map([
  [HEYGEN_VIDEO_TEXT_ENDPOINT, HEYGEN_VIDEO_IMAGE_ENDPOINT],
  [MINIMAX_H3_MAX_TEXT_ENDPOINT, MINIMAX_H3_MAX_IMAGE_ENDPOINT],
]);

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
