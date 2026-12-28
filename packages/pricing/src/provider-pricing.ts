import { ceilPricingProduct } from './decimal-pricing';

// Model pricing - Source: replicate.com/pricing (Jan 2026)
// Image models: per output image (flat rate)
// Video models: per second of output video
// LLM models: per token

export const PRICING = {
  'imagen-4': 0.15,
  // Legacy aliases
  'imagen-4-fast': 0.039,
  // LLM (per token, derived from $9.50/million)
  llama: 0.0000095,
  'luma-reframe-image': {
    'photon-1': 0.03,
    'photon-flash-1': 0.01,
  },
  'luma-reframe-video': 0.06, // per second
  // Image generation (per image)
  'nano-banana': 0.039,
  'nano-banana-pro': {
    '1K': 0.15,
    '2K': 0.15,
    '4K': 0.3,
  },
  // Topaz Upscale (tiered by megapixels)
  'topaz-image-upscale': [
    { maxMP: 1, price: 0.05 },
    { maxMP: 4, price: 0.08 },
    { maxMP: 9, price: 0.16 },
    { maxMP: 16, price: 0.27 },
    { maxMP: 25, price: 0.41 },
    { maxMP: Infinity, price: 0.82 },
  ],
  // Topaz Video (per 5 seconds based on resolution and fps)
  'topaz-video-upscale': {
    '4k-15': 0.187,
    '4k-24': 0.299,
    '4k-30': 0.373,
    '4k-60': 0.747,
    '720p-15': 0.014,
    '720p-24': 0.022,
    '720p-30': 0.027,
    '720p-60': 0.054,
    '1080p-15': 0.051,
    '1080p-24': 0.081,
    '1080p-30': 0.101,
    '1080p-60': 0.203,
  },
  'veo-3': { withAudio: 0.4, withoutAudio: 0.2 },
  // Legacy aliases
  'veo-3-fast': { withAudio: 0.15, withoutAudio: 0.1 },
  'veo-3.1': { withAudio: 0.4, withoutAudio: 0.2 },
  // Video generation (per second)
  'veo-3.1-fast': { withAudio: 0.15, withoutAudio: 0.1 },
} as const;

export const TOPAZ_VIDEO_UPSCALE_RESOLUTIONS = ['720p', '1080p', '4k'] as const;

/** Topaz image `upscale_factor` values; the upscale service defaults to 4x. */
const TOPAZ_IMAGE_UPSCALE_FACTORS: Readonly<Record<string, number>> = {
  '2x': 2,
  '4x': 4,
  '6x': 6,
  None: 1,
};

/** Linear scale of a Topaz image upscale, or null for an unknown factor. */
export function topazImageUpscaleFactor(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return 4;
  return typeof value === 'string'
    ? (TOPAZ_IMAGE_UPSCALE_FACTORS[value] ?? null)
    : null;
}
export const TOPAZ_VIDEO_UPSCALE_FPS = [15, 24, 30, 60] as const;

export type TopazVideoUpscaleResolution =
  (typeof TOPAZ_VIDEO_UPSCALE_RESOLUTIONS)[number];
export type TopazVideoUpscaleFps = number;

export function isTopazVideoUpscaleResolution(
  value: unknown,
): value is TopazVideoUpscaleResolution {
  return TOPAZ_VIDEO_UPSCALE_RESOLUTIONS.some((item) => item === value);
}

export function isTopazVideoUpscaleFps(
  value: unknown,
): value is TopazVideoUpscaleFps {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 15 &&
    value <= 60
  );
}

/** Relative to the former 1080p/30 quote, which remains the default. */
export function getTopazVideoUpscaleCreditMultiplier(
  resolution: TopazVideoUpscaleResolution,
  fps: TopazVideoUpscaleFps,
): number {
  const prices = PRICING['topaz-video-upscale'];
  const priceKey = `${resolution}-${fps}` as keyof typeof prices;
  const thirtyFpsKey = `${resolution}-30` as keyof typeof prices;
  const publishedPrice = prices[priceKey];
  const thirtyFpsPrice = prices[thirtyFpsKey];
  const effectivePrice = publishedPrice ?? thirtyFpsPrice * (fps / 30);
  return effectivePrice / PRICING['topaz-video-upscale']['1080p-30'];
}

export function quoteTopazVideoUpscaleCredits(
  baseCredits: number,
  resolution: TopazVideoUpscaleResolution,
  fps: TopazVideoUpscaleFps,
): number {
  return Math.max(
    1,
    Math.ceil(
      baseCredits * getTopazVideoUpscaleCreditMultiplier(resolution, fps),
    ),
  );
}

const KLING_V3_VIDEO_KEYS = new Set([
  'kwaivgi/kling-v3-video',
  'kwaivgi/kling-v3-omni-video',
]);

/**
 * Resolution multiplier applied to the selected model's draft/base credit
 * rate. Exact published bands win; generic fallbacks preserve the historical
 * 1080p=2x rule and make 4K an explicit reservation instead of underbilling.
 */
export function getVideoGenerationResolutionCreditMultiplier(
  modelKey: string,
  resolution?: string,
): number {
  const normalizedResolution = resolution?.toLowerCase();

  if (modelKey === 'minimax/h3') {
    return normalizedResolution === '768p' ? 0.08 / 0.13 : 1;
  }
  // H3 Lite is seeded at its 768P rate ($0.04/s); 480P is $0.025/s.
  // P-Video 2 Pro is seeded at its 768p speed rate ($0.035/s).
  if (modelKey === 'prunaai/p-video-2-pro') {
    if (normalizedResolution === '480p') return 0.02 / 0.035;
    if (normalizedResolution === '1080p') return 0.055 / 0.035;
    return 1;
  }
  if (modelKey === 'minimax/h3-lite') {
    return normalizedResolution === '480p' ? 0.025 / 0.04 : 1;
  }
  // Gemini Omni Flash 1.2 on fal is seeded at its 720p rate ($0.0819/s).
  if (modelKey === 'fal/google/gemini-omni-flash') {
    if (normalizedResolution === '360p') return 0.0273 / 0.0819;
    if (normalizedResolution === '1080p') return 0.1229 / 0.0819;
    if (normalizedResolution === '4k') return 0.2457 / 0.0819;
    return 1;
  }
  // Kling 4.5 Preview on fal is seeded at its 1080p rate.
  if (modelKey === 'fal/kling/v4.5-preview/text-to-video') {
    return normalizedResolution === '480p' ? 0.049 / 0.197 : 1;
  }
  // Seedance 2.0 Mini on fal bills pixels at one token rate and is seeded at
  // 720p; 480p renders 864x496.
  if (modelKey === 'fal/bytedance/seedance-2.0/mini/reference-to-video') {
    return normalizedResolution === '480p' ? (864 * 496) / (1280 * 720) : 1;
  }
  // Seedance 2.6 on fal bills pixels at a per-resolution token rate and is
  // seeded at 720p: 1080p has 2.25x the pixels and 4K has 9x.
  if (modelKey === 'fal/bytedance/seedance-2.6/text-to-video') {
    if (normalizedResolution === '1080p') return (2.25 * 0.0256) / 0.0234;
    if (normalizedResolution === '4k') return (9 * 0.0104) / 0.0234;
    return 1;
  }
  if (modelKey === 'fal/minimax/h3-max/text-to-video') {
    if (normalizedResolution === '480p') return 0.05 / 0.08;
    if (normalizedResolution === '1080p') return 0.16 / 0.08;
    return 1;
  }
  // HeyGen Video 1 on fal is seeded at its 768p rate: 1080p and 2K bill 3x.
  if (modelKey === 'fal/heygen/heygen-video/text-to-video') {
    return normalizedResolution === '1080p' || normalizedResolution === '2k'
      ? 3
      : 1;
  }
  if (KLING_V3_VIDEO_KEYS.has(modelKey)) {
    if (normalizedResolution === 'pro') {
      return 0.224 / 0.168;
    }
    if (normalizedResolution === '4k') {
      return 2.5;
    }
  }
  if (normalizedResolution === '4k') {
    return 4;
  }
  if (
    normalizedResolution === '1080p' ||
    normalizedResolution === 'high' ||
    normalizedResolution === 'pro'
  ) {
    return 2;
  }
  return 1;
}

const GPT_IMAGE_2_5_KEYS = new Set([
  'openai/gpt-image-2.5-flare',
  'openai/gpt-image-2.5-sunburst',
]);

const GPT_IMAGE_KEYS = new Set([
  'fal-ai/gpt-image-2',
  'fal-ai/gpt-image-2.6-flare',
  'fal-ai/gpt-image-2.6-sunburst',
  'openai/gpt-image-1.5',
  'openai/gpt-image-2',
]);

/**
 * Quality multiplier against the catalog's top OpenAPI band (`max` for 2.5,
 * `high` for 1.5/2). Missing or unknown quality bills as 1 so we never
 * undercharge. `auto` is billed as the top band for the same reason.
 */
export function getImageGenerationQualityCreditMultiplier(
  modelKey: string,
  quality?: string,
): number {
  if (GPT_IMAGE_2_5_KEYS.has(modelKey)) {
    switch (quality) {
      case 'low':
        return 0.028;
      case 'medium':
        return 0.063;
      case 'high':
        return 0.25;
      case 'xhigh':
        return 0.445;
      default:
        return 1;
    }
  }

  if (GPT_IMAGE_KEYS.has(modelKey)) {
    switch (quality) {
      case 'low':
        return 0.112;
      case 'medium':
        return 0.25;
      default:
        return 1;
    }
  }

  return 1;
}

export function quoteImageGenerationQualityCredits(
  baseCredits: number,
  modelKey: string,
  quality?: string,
): number {
  return Math.max(
    1,
    Math.ceil(
      baseCredits *
        getImageGenerationQualityCreditMultiplier(modelKey, quality),
    ),
  );
}

export interface VideoGenerationCreditQuoteInput {
  cost: number;
  costPerUnit?: number | null;
  duration?: number;
  minCost?: number | null;
  modelKey: string;
  outputs?: number;
  pricingType?: string | null;
  resolution?: string;
}

export const FABRICATED_VIDEO_EXTENSION_STITCH_CREDITS = 1;

export interface VideoExtensionCreditQuoteInput
  extends VideoGenerationCreditQuoteInput {
  dispatchMode: 'fabricated' | 'native';
}

/** Mirrors the deferred server reservation so a displayed quote is billable. */
export function quoteVideoGenerationCredits({
  cost,
  costPerUnit,
  duration,
  minCost,
  modelKey,
  outputs = 1,
  pricingType,
  resolution,
}: VideoGenerationCreditQuoteInput): number {
  const durationCost =
    pricingType === 'per-second' && duration && costPerUnit
      ? ceilPricingProduct([duration, costPerUnit])
      : cost;
  const baseCost = Math.max(durationCost, minCost ?? 0);
  const resolutionCost = Math.ceil(
    baseCost *
      getVideoGenerationResolutionCreditMultiplier(modelKey, resolution),
  );
  return resolutionCost * Math.max(1, outputs);
}

/** Extension bills the continuation once, plus only the fabricated stitch. */
export function quoteVideoExtensionCredits(
  input: VideoExtensionCreditQuoteInput,
): number {
  return (
    quoteVideoGenerationCredits(input) +
    (input.dispatchMode === 'fabricated'
      ? FABRICATED_VIDEO_EXTENSION_STITCH_CREDITS
      : 0)
  );
}

// Type definitions derived from PRICING
export type ImageModel =
  | 'nano-banana'
  | 'nano-banana-pro'
  | 'imagen-4-fast'
  | 'imagen-4';
export type VideoModel = 'veo-3.1-fast' | 'veo-3.1' | 'veo-3-fast' | 'veo-3';
export type LumaImageModel = 'photon-flash-1' | 'photon-1';

// Node type classifications for cost calculation
export const IMAGE_NODE_TYPES = [
  'imageGen',
  'image-gen',
  'ImageGenNode',
] as const;
export const VIDEO_NODE_TYPES = [
  'videoGen',
  'video-gen',
  'VideoGenNode',
] as const;
export const LUMA_NODE_TYPES = [
  'reframe',
  'lumaReframeImage',
  'lumaReframeVideo',
] as const;
export const TOPAZ_NODE_TYPES = [
  'upscale',
  'topazImageUpscale',
  'topazVideoUpscale',
] as const;

// Default video duration (seconds)
export const DEFAULT_VIDEO_DURATION = 8;

// Shared option arrays for UI dropdowns
// These derive from the types in packages/contracts/src/types but provide runtime arrays
export const ASPECT_RATIOS = [
  '1:1',
  '16:9',
  '9:16',
  '4:3',
  '3:4',
  '4:5',
  '5:4',
  '2:3',
  '3:2',
  '21:9',
] as const;

export const VIDEO_ASPECT_RATIOS = ['16:9', '9:16'] as const;

export const RESOLUTIONS = ['1K', '2K', '4K'] as const;

export const VIDEO_RESOLUTIONS = ['720p', '1080p'] as const;

export const VIDEO_DURATIONS = [4, 6, 8] as const;

export const OUTPUT_FORMATS = ['jpg', 'png', 'webp'] as const;

export const LUMA_ASPECT_RATIOS = [
  '1:1',
  '3:4',
  '4:3',
  '9:16',
  '16:9',
  '9:21',
  '21:9',
] as const;
