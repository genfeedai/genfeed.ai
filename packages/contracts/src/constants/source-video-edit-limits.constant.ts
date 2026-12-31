import { MODEL_KEYS } from './model-keys.constant';

/** What a provider accepts of a video it edits. */
export interface SourceVideoEditLimits {
  /** Length of the video, in seconds. */
  seconds: { max: number; min: number };
  /** Length of each side, in pixels. */
  sidePx: { max: number; min: number };
}

/**
 * The published limits of every model that edits a video. The API refuses a
 * video outside them, and the page says so before anyone asks for a price.
 */
export const SOURCE_VIDEO_EDIT_LIMITS = {
  [MODEL_KEYS.FAL_META_MUSE_VIDEO_2]: {
    seconds: { max: 30, min: 4 },
    sidePx: { max: 4553, min: 300 },
  },
  [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4]: {
    seconds: { max: 30, min: 3 },
    sidePx: { max: 4553, min: 700 },
  },
  [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH]: {
    seconds: { max: 20, min: 3 },
    sidePx: { max: 4553, min: 700 },
  },
} as const satisfies Record<string, SourceVideoEditLimits>;
