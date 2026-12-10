import { MODEL_KEYS } from '@genfeedai/contracts/constants';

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
  /** Length of each reference video, in seconds. */
  referenceVideoSeconds: { max: number; min: number };
  /** Combined length of all reference videos, when the provider caps it. */
  referenceVideosTotalSeconds?: number;
  /**
   * How many reference videos Genfeed sends. The provider schema sets no
   * count; this is Genfeed's own cap until a paid probe shows more is safe.
   */
  referenceVideoCount: number;
  /** Where the limits come from. */
  source: string;
}

const KLING_V4_SOURCE = 'https://replicate.com/kwaivgi/kling-v4.0/api/schema';
const KLING_V4_FLASH_SOURCE =
  'https://replicate.com/kwaivgi/kling-v4-flash/api/schema';

/** "min 300px, aspect ratio between 2:5 and 5:2" for every Kling 4 frame image. */
const KLING_FRAME_IMAGE = {
  aspect: { max: 5 / 2, min: 2 / 5 },
  minSidePx: 300,
} as const;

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
      referenceVideoCount: 3,
      referenceVideoSeconds: { max: 30, min: 3 },
      referenceVideoSidePx: { max: 4553, min: 700 },
      source: KLING_V4_SOURCE,
    },
  ],
  [
    MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
    {
      clipSeconds: { max: 20, min: 3 },
      frameImage: KLING_FRAME_IMAGE,
      imagesInTotal: 10,
      referenceVideoCount: 3,
      referenceVideoSeconds: { max: 20, min: 3 },
      referenceVideoSidePx: { max: 4553, min: 700 },
      referenceVideosTotalSeconds: 20,
      source: KLING_V4_FLASH_SOURCE,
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
  video: { height?: number; seconds: number; width?: number },
): string | undefined {
  const { referenceVideoSeconds: seconds, referenceVideoSidePx: side } = limits;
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
