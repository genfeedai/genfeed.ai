import {
  MODEL_KEYS,
  SOURCE_VIDEO_EDIT_LIMITS,
} from '@genfeedai/contracts/constants';

/**
 * Input limits a video provider publishes in its own input schema. Each entry
 * is pinned to the schema recorded in `fixtures/provider-schemas` by
 * `provider-video-input-limits.spec.ts`, so a limit cannot drift from its
 * source. A request over a limit is rejected before any credit is held; it is
 * never shortened or trimmed to fit.
 */
export interface ProviderVideoInputLimits {
  /** Clip length the provider accepts, in seconds. */
  clipSeconds: { max: number; min: number };
  /** Start, end, middle and reference images share one cap. */
  imagesInTotal: number;
  /**
   * Shortest side and aspect range of a frame image (start, end and middle
   * frames). Reference images carry no published size limit.
   */
  frameImage: { aspect: { max: number; min: number }; minSidePx: number };
  /** Side length range of a reference video, in pixels. */
  referenceVideoSidePx: { max: number; min: number };
  /** Width-to-height range of a source or reference video. */
  referenceVideoAspect: { max: number; min: number };
  /** Largest source or reference video file, in bytes. */
  referenceVideoMaxBytes: number;
  /** Length of each reference video, in seconds. */
  referenceVideoSeconds: { max: number; min: number };
  /** Combined length of all reference videos, when the provider caps it. */
  referenceVideosTotalSeconds?: number;
  /**
   * Total source and reference video count published in the provider README.
   */
  referenceVideoCount: number;
  /** Where the limits come from. */
  source: string;
}

const KLING_V4_SOURCE = 'https://replicate.com/kwaivgi/kling-v4.0/api/schema';
const KLING_V4_FLASH_SOURCE =
  'https://replicate.com/kwaivgi/kling-v4-flash/api/schema';
const MUSE_VIDEO_2_SOURCE =
  'https://fal.ai/models/meta/muse-video-2/video-to-video';

/** "min 300px, aspect ratio between 2:5 and 5:2" for every Kling 4 frame image. */
const KLING_FRAME_IMAGE = {
  aspect: { max: 5 / 2, min: 2 / 5 },
  minSidePx: 300,
} as const;

/** Kling 4 README: input videos are 2:5 to 5:2 and at most 300 MB. */
const KLING_REFERENCE_VIDEO_ASPECT = { max: 5 / 2, min: 2 / 5 } as const;
const KLING_REFERENCE_VIDEO_MAX_BYTES = 300_000_000;

const PROVIDER_VIDEO_INPUT_LIMITS: ReadonlyMap<
  string,
  ProviderVideoInputLimits
> = new Map([
  [
    MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    {
      clipSeconds: { max: 30, min: 3 },
      frameImage: KLING_FRAME_IMAGE,
      imagesInTotal: 10,
      referenceVideoCount: 5,
      referenceVideoSeconds:
        SOURCE_VIDEO_EDIT_LIMITS[MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4].seconds,
      referenceVideosTotalSeconds: 30,
      referenceVideoAspect: KLING_REFERENCE_VIDEO_ASPECT,
      referenceVideoMaxBytes: KLING_REFERENCE_VIDEO_MAX_BYTES,
      referenceVideoSidePx:
        SOURCE_VIDEO_EDIT_LIMITS[MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4].sidePx,
      source: KLING_V4_SOURCE,
    },
  ],
  [
    MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
    {
      clipSeconds: { max: 20, min: 3 },
      frameImage: KLING_FRAME_IMAGE,
      imagesInTotal: 10,
      referenceVideoCount: 5,
      referenceVideoSeconds:
        SOURCE_VIDEO_EDIT_LIMITS[MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH]
          .seconds,
      referenceVideoAspect: KLING_REFERENCE_VIDEO_ASPECT,
      referenceVideoMaxBytes: KLING_REFERENCE_VIDEO_MAX_BYTES,
      referenceVideoSidePx:
        SOURCE_VIDEO_EDIT_LIMITS[MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH]
          .sidePx,
      referenceVideosTotalSeconds: 20,
      source: KLING_V4_FLASH_SOURCE,
    },
  ],
  [
    MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
    {
      clipSeconds: { max: 30, min: 4 },
      frameImage: KLING_FRAME_IMAGE,
      imagesInTotal: 20,
      referenceVideoCount: 5,
      referenceVideoSeconds:
        SOURCE_VIDEO_EDIT_LIMITS[MODEL_KEYS.FAL_META_MUSE_VIDEO_2].seconds,
      referenceVideoAspect: KLING_REFERENCE_VIDEO_ASPECT,
      referenceVideoMaxBytes: KLING_REFERENCE_VIDEO_MAX_BYTES,
      referenceVideoSidePx:
        SOURCE_VIDEO_EDIT_LIMITS[MODEL_KEYS.FAL_META_MUSE_VIDEO_2].sidePx,
      referenceVideosTotalSeconds: 30,
      source: MUSE_VIDEO_2_SOURCE,
    },
  ],
]);

export function getProviderVideoInputLimits(
  modelKey: string,
): ProviderVideoInputLimits | undefined {
  return PROVIDER_VIDEO_INPUT_LIMITS.get(modelKey);
}

export function requireProviderVideoInputLimits(
  modelKey: string,
): ProviderVideoInputLimits {
  const limits = getProviderVideoInputLimits(modelKey);
  if (!limits) {
    throw new Error(`No recorded provider input limits for ${modelKey}`);
  }
  return limits;
}

/** Rejects a reference video the provider would refuse; `undefined` sizes are unknown and pass. */
export function describeReferenceVideoViolation(
  limits: ProviderVideoInputLimits,
  video: { bytes?: number; height?: number; seconds: number; width?: number },
): string | undefined {
  const {
    referenceVideoAspect: aspect,
    referenceVideoMaxBytes: maxBytes,
    referenceVideoSeconds: seconds,
    referenceVideoSidePx: side,
  } = limits;
  if (video.seconds < seconds.min || video.seconds > seconds.max) {
    return `Each reference video must be ${seconds.min} to ${seconds.max} seconds long; this one is ${video.seconds.toFixed(1)} s. Trim it or pick another clip.`;
  }
  for (const [label, value] of [
    ['width', video.width],
    ['height', video.height],
  ] as const) {
    if (value !== undefined && value > 0 && value < side.min) {
      return `Reference videos must be at least ${side.min} px on each side; this one is ${label} ${value} px. Re-render it larger.`;
    }
    if (value !== undefined && value > side.max) {
      return `Reference videos must be at most ${side.max} px on each side; this one is ${label} ${value} px. Scale it down.`;
    }
  }
  if (video.width && video.height && video.width > 0 && video.height > 0) {
    const ratio = video.width / video.height;
    if (ratio < aspect.min || ratio > aspect.max) {
      return `Source and reference videos must have an aspect ratio between 2:5 and 5:2; this one is ${video.width}x${video.height}. Crop it closer to the video's format.`;
    }
  }
  if (video.bytes !== undefined && video.bytes > maxBytes) {
    return `Source and reference videos must be at most ${Math.round(maxBytes / 1_000_000)} MB; this one is ${(video.bytes / 1_000_000).toFixed(0)} MB. Compress or trim it.`;
  }
  return undefined;
}

/** Rejects a start, end or middle frame the provider would refuse; unknown sizes pass. */
export function describeFrameImageViolation(
  limits: ProviderVideoInputLimits,
  image: { height?: number; width?: number },
  role: string,
): string | undefined {
  const { width, height } = image;
  if (!width || !height || width <= 0 || height <= 0) return undefined;
  const { aspect, minSidePx } = limits.frameImage;
  if (Math.min(width, height) < minSidePx) {
    return `The ${role} must be at least ${minSidePx} px on each side; this one is ${width}x${height}. Use a larger image.`;
  }
  const ratio = width / height;
  if (ratio < aspect.min || ratio > aspect.max) {
    return `The ${role} must have an aspect ratio between 2:5 and 5:2; this one is ${width}x${height}. Crop it closer to the video's format.`;
  }
  return undefined;
}
