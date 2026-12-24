import {
  CostTier,
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
  PricingType,
  QualityTier,
  SpeedTier,
} from '..';
import { MODEL_KEYS } from './model-keys.constant';

/**
 * Curated media defaults for the model registry seed.
 *
 * **Bill-time path (preferred):** store raw provider USD in `providerCostUsd`.
 * Credits guard multiplies by units and runs `applyMargin`, which reads the
 * live admin `PlatformSetting.marginMultiplierGeneration`. Change margin →
 * next generate re-prices without rewriting model rows.
 *
 * **providerCostUsd unit** follows `pricingType`:
 * - FLAT → USD per run/image
 * - PER_SECOND → USD per output second
 *
 * `cost` / `costPerUnit` remain as display/legacy fallbacks (pre-baked credits
 * at margin 1.0). Prefer updating `providerCostUsd` when list prices change.
 *
 * List prices last reviewed 2026-08.
 */
export const CURATED_MEDIA_MODELS = [
  ...[ModelCategory.IMAGE, ModelCategory.IMAGE_EDIT].map((category) => ({
    category,
    cost: 8,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'FLUX.3 Image — generation and reference editing with up to ten images, five resolutions and one output.',
    isDefault: category === ModelCategory.IMAGE_EDIT,
    isHighlighted: true,
    key:
      category === ModelCategory.IMAGE
        ? MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE
        : MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE_EDIT,
    // Own key as endpoint: `models_provider_endpoint_key` forbids two rows on
    // one (provider, endpoint). Dispatch maps the edit row back to the hosted
    // model with `resolveFlux3ReplicateEndpoint`.
    endpoint:
      category === ModelCategory.IMAGE
        ? MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE
        : MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE_EDIT,
    label: category === ModelCategory.IMAGE ? 'FLUX.3' : 'FLUX.3 Edit',
    pricingType: PricingType.FLAT,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'flux-3-image', owner: 'black-forest-labs' },
    providerCostUsd: 0.024,
  })),
  {
    category: ModelCategory.IMAGE_EDIT,
    cost: 20,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.ULTRA,
    speedTier: SpeedTier.MEDIUM,
    description:
      'Ideogram 4.5 — instruction-based image editing with up to five source images and an optional mask. Medium quality preserves source proportions by default.',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5,
    label: 'Ideogram 4.5',
    pricingType: PricingType.FLAT,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'ideogram-4-5', owner: 'ideogram-ai' },
    providerCostUsd: 0.06,
  },
  {
    category: ModelCategory.IMAGE,
    cost: 12,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.STANDARD,
    speedTier: SpeedTier.MEDIUM,
    description:
      'Google Nano Banana 2 Lite — fast 1K image generation and editing with up to 14 references.',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2_LITE,
    label: 'Nano Banana 2 Lite',
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'nano-banana-2-lite', owner: 'google' },
    providerCostUsd: 0.034,
  },
  {
    category: ModelCategory.IMAGE,
    cost: 13,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.STANDARD,
    speedTier: SpeedTier.MEDIUM,
    description: 'Replicate Nano Banana image generation model',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
    label: 'Nano Banana',
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'nano-banana', owner: 'google' },
    providerCostUsd: 0.039,
  },
  {
    category: ModelCategory.IMAGE,
    cost: 45,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.ULTRA,
    speedTier: SpeedTier.MEDIUM,
    description: 'Replicate Nano Banana Pro image generation model',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO,
    label: 'Nano Banana Pro',
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'nano-banana-pro', owner: 'google' },
    providerCostUsd: 0.134,
  },
  {
    category: ModelCategory.IMAGE,
    cost: 13,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description: 'Replicate Nano Banana 2 image generation model',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2,
    label: 'Nano Banana 2',
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'nano-banana-2', owner: 'google' },
    providerCostUsd: 0.039,
  },
  {
    category: ModelCategory.IMAGE,
    cost: 12,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.FAST,
    description:
      'Google Nano Banana 2.1 — image generation and editing at 1K, 2K, and 4K with up to 14 references. The seeded USD is the 1K output price; 2K and 4K bill from the reviewed rate sheet.',
    isDefault: true,
    isHighlighted: true,
    key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2_1,
    label: 'Nano Banana 2.1',
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'nano-banana-2.1', owner: 'google' },
    providerCostUsd: 0.0336,
  },
  {
    category: ModelCategory.IMAGE,
    cost: 12,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.FAST,
    description:
      'Google Nano Banana 3 — precise image editing with transparent backgrounds, hex colour and font control, and up to 14 references at 1K, 2K, 4K, and 8K. The seeded USD is the 1K output price; 2K, 4K, and 8K bill from the reviewed rate sheet.',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3,
    label: 'Nano Banana 3',
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'nano-banana-3', owner: 'google' },
    providerCostUsd: 0.0336,
  },
  {
    category: ModelCategory.IMAGE,
    cost: 2,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.BASIC,
    speedTier: SpeedTier.FAST,
    description:
      'FLUX.1 Schnell — legacy speed-focused image model for development and compatibility. Production Auto uses current recommended models.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
    label: 'FLUX.1 Schnell',
    lifecycle: ModelLifecycle.LEGACY,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'flux-schnell', owner: 'black-forest-labs' },
    providerCostUsd: 0.003,
  },
  /**
   * Draft model for storyboard sketch stills (#6738). Replicate bills $0.001
   * per output megapixel plus $0.001 per input megapixel, and dispatch does
   * not report input megapixels, so the flat row covers a 1 MP output with up
   * to five references totalling about 9 MP.
   */
  {
    category: ModelCategory.IMAGE,
    cost: 4,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.BASIC,
    speedTier: SpeedTier.FAST,
    description:
      'FLUX.2 klein 4B — sub-second draft generation and reference editing with up to five images. Storyboard uses it for black-and-white sketch stills.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B,
    label: 'FLUX.2 klein 4B',
    pricingType: PricingType.FLAT,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'flux-2-klein-4b', owner: 'black-forest-labs' },
    providerCostUsd: 0.01,
  },
  /**
   * Cloud default. H3 costs $0.08/s at 768P and $0.13/s at 2K. Seed the
   * conservative 2K rate; the shared resolution quote/reservation discounts
   * the published 768P draft band when selected.
   * 5s → $0.65 provider cost; live credits come from applyMargin.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 217,
    costPerUnit: 44,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'MiniMax H3 — multimodal text, first/last-frame, and reference video generation with native audio at 768P or 2K.',
    isDefault: true,
    isHighlighted: true,
    key: MODEL_KEYS.REPLICATE_MINIMAX_H3,
    label: 'MiniMax H3',
    minCost: 174,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'h3', owner: 'minimax' },
    providerCostUsd: 0.13,
  },
  /**
   * MiniMax H3 Lite, billed per output second: $0.025/s at 480P, $0.04/s at
   * 768P (replicate.com/minimax/h3-lite, 2026-11-04). Seeded at the 768P
   * default; the resolution quote discounts 480P. Credits are
   * ceil(usd / 0.003): 5 s at 768P = $0.20, floor = 4 s at 480P = $0.10.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 67,
    costPerUnit: 14,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.STANDARD,
    speedTier: SpeedTier.FAST,
    description:
      'MiniMax H3 Lite — lower-cost H3 for drafts and volume: text, first/last-frame, and reference video generation with native audio at 480P or 768P.',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.REPLICATE_MINIMAX_H3_LITE,
    label: 'MiniMax H3 Lite',
    minCost: 34,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'h3-lite', owner: 'minimax' },
    providerCostUsd: 0.04,
  },
  /**
   * MiniMax H3 Highspeed, billed per output second at one 768P rate of
   * $0.06/s (replicate.com/minimax/h3-highspeed, 2026-11-04). 5 s = $0.30,
   * floor = 4 s = $0.24.
   */
  {
    category: ModelCategory.VIDEO,
    // $0.0202 per second at 3.33x is 6.73, ceiled to 7 credits a second.
    cost: 35,
    costPerUnit: 7,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.FAST,
    description:
      'MiniMax H3 Highspeed — faster H3 for everyday content: text, first/last-frame, and reference video generation with native audio at 768P.',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.REPLICATE_MINIMAX_H3_HIGHSPEED,
    label: 'MiniMax H3 Highspeed',
    minCost: 80,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'h3-highspeed', owner: 'minimax' },
    providerCostUsd: 0.06,
  },
  /**
   * sync lipsync-2, billed per output second. Replicate's model page lists no
   * price, so this is sync.so's own list rate: $0.04-$0.05/s at 25 fps
   * (docs/billing, 2026-10-17). Seeded at the top of the range so a platform
   * key never under-bills; the reviewed sheet carries the same rate.
   */
  {
    category: ModelCategory.VIDEO_EDIT,
    cost: 85,
    costPerUnit: 17,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'sync lipsync-2 — re-times the mouth of an existing video to supplied audio. 17 credits per second, 85 for a 5 s clip.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_SYNC_LIPSYNC_2,
    label: 'Lipsync 2',
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'lipsync-2', owner: 'sync' },
    providerCostUsd: 0.05,
  },
  /**
   * sync lipsync-2-pro, billed per output second. sync.so lists
   * $0.067-$0.083/s at 25 fps (docs/billing, 2026-10-17); seeded at the top.
   */
  {
    category: ModelCategory.VIDEO_EDIT,
    cost: 140,
    costPerUnit: 28,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.ULTRA,
    speedTier: SpeedTier.MEDIUM,
    description:
      'sync lipsync-2-pro — higher-fidelity lip-sync for an existing video, including teeth and facial detail. 28 credits per second, 140 for a 5 s clip.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_SYNC_LIPSYNC_2_PRO,
    label: 'Lipsync 2 Pro',
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'lipsync-2-pro', owner: 'sync' },
    providerCostUsd: 0.083,
  },
  /**
   * Legacy MiniMax I2V. Replicate bills per clip: $0.19 at 768p/6s (the
   * seeded default), $0.32 at 768p/10s, $0.33 at 1080p/6s. The reviewed
   * sheet prices the selected duration/resolution; this USD is the 6s 768p
   * band.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 64,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.STANDARD,
    speedTier: SpeedTier.FAST,
    description:
      'MiniMax Hailuo 2.3 Fast — image-to-video from a required first frame. Legacy.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
    label: 'Hailuo 2.3 Fast',
    pricingType: PricingType.FLAT,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'hailuo-2.3-fast', owner: 'minimax' },
    providerCostUsd: 0.19,
  },
  /**
   * Wan 2.2 image-to-video. Replicate bills per clip: $0.05/$0.065 at 480p
   * (base/interpolate) and $0.11/$0.145 at 720p. Seed the 720p base band;
   * the reviewed sheet prices interpolate and 480p.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 37,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.STANDARD,
    speedTier: SpeedTier.FAST,
    description:
      'Wan 2.2 I2V Fast — image-to-video with optional interpolation at 480p or 720p.',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.REPLICATE_WAN_VIDEO_WAN_2_2_I2V_FAST,
    label: 'Wan 2.2 I2V Fast',
    pricingType: PricingType.FLAT,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'wan-2.2-i2v-fast', owner: 'wan-video' },
    providerCostUsd: 0.11,
  },
  /**
   * HeyGen Video 1 on fal, the volume and draft tier: regular price $0.02/s at
   * 480p and 768p, $0.06/s at 1080p and 2K (fal model page, read 2026-11-24;
   * the 50% promotion on the page ended 2026-10-31). Seeded at the 768p
   * default; the resolution quote triples 1080p and 2K. Credits are
   * ceil(usd / 0.003): 5 s at 768p = $0.10. Not a default.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 34,
    costPerUnit: 7,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.STANDARD,
    speedTier: SpeedTier.FAST,
    description:
      'HeyGen Video 1 via fal — low-cost video with native audio from text, a first image or references, 5–15 seconds at 480p to 2K.',
    endpoint: 'heygen/heygen-video/text-to-video',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.FAL_HEYGEN_VIDEO,
    label: 'HeyGen Video 1',
    minCost: 34,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.FAL,
    providerConfig: { name: 'heygen-video/text-to-video', owner: 'heygen' },
    providerCostUsd: 0.02,
  },
  /**
   * fal list price (2026-12-15): $0.197/s at 1080p, $0.049/s for a 480p
   * draft. Text and image endpoints match. Seeded at the default 1080p band;
   * the resolution quote discounts the draft. `minCost` is a 3 s draft.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 657,
    costPerUnit: 66,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.ULTRA,
    speedTier: SpeedTier.SLOW,
    description:
      'Kling 4.5 Preview via fal — 3–45 second multi-shot video in one generation, with 480p drafts, 1080p output, and optional start/end frames.',
    endpoint: 'kling/v4.5-preview/text-to-video',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.FAL_KLING_V4_5_PREVIEW,
    label: 'Kling 4.5 Preview',
    minCost: 49,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.FAL,
    providerConfig: {
      name: 'kling-v4.5-preview/text-to-video',
      owner: 'kwaivgi',
    },
    providerCostUsd: 0.197,
  },
  /**
   * fal price (2026-12-23): $0.007 per 1,000 tokens at 480p and 720p, so
   * $0.1512/s at 720p 16:9. With a reference clip, input and output both bill
   * at $0.0042. Credits are ceil(usd / 0.003); `minCost` is a 4 s clip.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 252,
    costPerUnit: 51,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.STANDARD,
    speedTier: SpeedTier.FAST,
    description:
      'ByteDance Seedance 2.0 Mini via fal — 4–15 second video up to 720p with native audio, guided by up to nine reference images and three reference clips.',
    endpoint: 'bytedance/seedance-2.0/mini/reference-to-video',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_0_MINI,
    label: 'Seedance 2.0 Mini Reference to Video',
    minCost: 202,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.FAL,
    providerConfig: {
      name: 'seedance-2.0/mini/reference-to-video',
      owner: 'bytedance',
    },
    providerCostUsd: 0.1512,
  },
  /**
   * fal price (2026-12-18): $0.0226 per 1,000 tokens at 720p, where tokens are
   * width x height x seconds x 24 / 1024, so $0.48816/s at 16:9. The resolution
   * quote raises 1080p and 4K. Text, image and reference endpoints match.
   * Credits are ceil(usd / 0.003): 5 s = $2.44; `minCost` is a 4 s clip.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 814,
    costPerUnit: 163,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.ULTRA,
    speedTier: SpeedTier.SLOW,
    description:
      'ByteDance Seedance 2.6 via fal — 4–30 second video up to 4K with native audio from text, first and last frames, or up to 30 reference images.',
    endpoint: 'bytedance/seedance-2.6/text-to-video',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_6,
    label: 'Seedance 2.6',
    minCost: 651,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.FAL,
    providerConfig: {
      name: 'seedance-2.6/text-to-video',
      owner: 'bytedance',
    },
    providerCostUsd: 0.48816,
  },
  /**
   * fal price (2026-12-17): $0.08/s at 720p, the only resolution, which is
   * also Meta's own list price. Text, image and reference endpoints match.
   * Credits are ceil(usd / 0.003): 5 s = $0.40; `minCost` is a 4 s clip.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 134,
    costPerUnit: 27,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'Meta Muse Video 2 via fal — 4–30 second 720p video with native audio from text, a first image, up to 20 reference images, native clip extension, or natural-language video editing.',
    endpoint: 'meta/muse-video-2/text-to-video',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
    label: 'Muse Video 2',
    minCost: 107,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.FAL,
    providerConfig: { name: 'muse-video-2/text-to-video', owner: 'meta' },
    providerCostUsd: 0.08,
  },
  /**
   * fal list price after the October 15, 2026 promotion: $0.05/s at 480P,
   * $0.08/s at 768P, $0.16/s at 1080P. Text and image endpoints match.
   * Seed the default 768P band; the resolution quote discounts 480P and
   * doubles 1080P.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 134,
    costPerUnit: 27,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'MiniMax H3 Max via fal — 5–15 second video with native synchronized audio, 480P/768P/1080P output, and optional first/last frames.',
    endpoint: 'minimax/h3-max/text-to-video',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.FAL_MINIMAX_H3_MAX,
    label: 'MiniMax H3 Max',
    minCost: 84,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.FAL,
    providerConfig: { name: 'h3-max/text-to-video', owner: 'minimax' },
    providerCostUsd: 0.08,
  },
  /**
   * Realtime Director route. Fal list price after the October 15, 2026
   * promotion is $0.08/s, and 1080P is 2×. Every session bills at least
   * 60 seconds ($4.80 at 480P/768P, $9.60 at 1080P). `cost` and `minCost`
   * are that 60-second standard-rate floor. The reserved quantity is the
   * user-declared ceiling, not a plan tier.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 1599,
    costPerUnit: 27,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'MiniMax H3 Max Director — realtime steered video billed per elapsed second, including idle time, with a 60-second session minimum.',
    endpoint: 'minimax/h3-max/director',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.FAL_MINIMAX_H3_MAX_DIRECTOR,
    label: 'H3 Max Director',
    minCost: 1599,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.FAL,
    providerConfig: { name: 'h3-max/director', owner: 'minimax' },
    providerCostUsd: 0.08,
  },
  /**
   * Premium long-form video. providerCostUsd is **per second**
   * (720p-safe ~$0.24/s). 5s → $1.20 provider cost; live credits from applyMargin.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 400,
    costPerUnit: 80,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.ULTRA,
    speedTier: SpeedTier.SLOW,
    description:
      'ByteDance Seedance 2.5 — flagship multimodal video with native audio (up to 30s). Expensive; prefer short drafts.',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
    label: 'Seedance 2.5',
    minCost: 200,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'seedance-2.5', owner: 'bytedance' },
    providerCostUsd: 0.24,
  },
  /**
   * Gemini Omni Flash 1.2 on fal (read 2026-11-24): $0.0273/s at 360p,
   * $0.0819/s at 720p, $0.1229/s at 1080p and $0.2457/s at 4K, native audio
   * included, plus $1.50 per 1M input tokens, which dispatch cannot meter (a
   * text prompt is a fraction of a cent). Seeded at the 720p default; the
   * resolution quote scales the other bands. Credits are ceil(usd / 0.003):
   * 8 s at 720p = $0.6552, floor = 3 s at 360p. It replaces the first Omni
   * Flash endpoint ($0.13/s), which is gone from the rate sheet.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 219,
    costPerUnit: 28,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.FAST,
    description:
      'Google Gemini Omni Flash 1.2 via fal — synchronized-audio video from text, a first image, or up to three reference images, 3–15 seconds at 360p to 4K.',
    endpoint: 'google/gemini-omni-flash/v1.2/text-to-video',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH,
    label: 'Gemini Omni Flash 1.2',
    minCost: 28,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.FAL,
    providerConfig: { name: 'gemini-omni-flash', owner: 'google' },
    providerCostUsd: 0.0819,
  },
  /**
   * Kling 4.0 on Replicate (read 2026-12-06): $0.157/s at 720p and $0.235/s
   * at 1080p for text, keyframe or reference-image input. Video input bills
   * separately and is never sent. Seeded at the 1080p default; the resolution
   * quote scales the 720p band. Credits are ceil(usd / 0.003): 5 s at 1080p =
   * $1.175, floor = 3 s at 720p. fal lists no Kling 4 endpoint (sitemap checked
   * 2026-12-06), so Replicate is the only route.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 392,
    costPerUnit: 79,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.SLOW,
    description:
      'Kling 4.0 — 3 to 30 second video at 720p or 1080p from text, a first and last frame, middle keyframes, or up to ten reference images.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    label: 'Kling 4.0',
    minCost: 157,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'kling-v4.0', owner: 'kwaivgi' },
    providerCostUsd: 0.235,
  },
  /**
   * Kling 4.0 Flash on Replicate (read 2026-12-06): $0.094/s at 720p for text
   * or image input, 720p only, 3 to 20 s. Video input bills separately and is
   * never sent. Credits are ceil(usd / 0.003): 5 s = $0.47, floor = 3 s.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 160,
    costPerUnit: 32,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.FAST,
    description:
      'Kling 4.0 Flash — the faster, cheaper Kling 4.0: 3 to 20 second 720p video from text, a first frame, or up to ten reference images.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
    label: 'Kling 4.0 Flash',
    minCost: 94,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'kling-v4-flash', owner: 'kwaivgi' },
    providerCostUsd: 0.094,
  },
  /**
   * Cheapest T2V already wired in the Replicate video builder.
   * providerCostUsd is **per second** at 720p draft-off ($0.02/s).
   * 1080p draft-off is $0.04/s. Draft mode is not dispatched.
   * 5s → $0.10 provider cost; live credits come from applyMargin.
   * Cloud keeps MiniMax H3 as `isDefault`; local/e2e promote this row.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 35,
    costPerUnit: 7,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.BASIC,
    speedTier: SpeedTier.FAST,
    description:
      'PrunaAI P-Video — cheapest text-to-video (T2V/I2V, draft mode). Use for local and e2e.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO,
    label: 'P-Video',
    minCost: 10,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'p-video', owner: 'prunaai' },
    providerCostUsd: 0.02,
  },
  /**
   * P-Video 2 — Replicate list $0.03/s at 720p, $0.06/s at 1080p (draft mode
   * halves both). Seeded at the 720p base rate; live credit pricing turns
   * $0.03/s into 10 credits/s, so the seed carries the same figures.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 50,
    costPerUnit: 10,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.BASIC,
    speedTier: SpeedTier.FAST,
    description:
      'PrunaAI P-Video 2 — quality-focused text-to-video and image-to-video, up to 1080p.',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO_2,
    label: 'P-Video 2',
    minCost: 10,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'p-video-2', owner: 'prunaai' },
    providerCostUsd: 0.03,
  },
  /**
   * P-Video 2 Pro, the short-hook tier. Replicate bills per second of output by
   * mode and resolution (page read 2026-11-24): speed mode, the provider
   * default, is $0.035/s at 768p, $0.02/s at 480p and $0.055/s at 1080p. Seeded
   * at the 768p speed rate; the resolution quote scales 480p and 1080p. Credits
   * are ceil(usd / 0.003): 5 s at 768p = $0.175.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 59,
    costPerUnit: 12,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.FAST,
    description:
      'PrunaAI P-Video 2 Pro — low-cost text-to-video and image-to-video with audio for short social hooks, 5–15 seconds at 480p to 1080p.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO_2_PRO,
    label: 'P-Video 2 Pro',
    minCost: 34,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'p-video-2-pro', owner: 'prunaai' },
    providerCostUsd: 0.035,
  },
  /**
   * Wan 3 — Replicate list $0.035/s at 480p, $0.07/s at 720p, $0.14/s at 1080p
   * (billing tiers read 2026-11-24). Seeded at the 720p base rate; the reviewed
   * rate sheet quotes the other bands per resolution. Credits are
   * ceil(usd / 0.003): $0.07/s is 24 credits/s, 5 s is 117.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 117,
    costPerUnit: 24,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'Alibaba Wan 3 — text-to-video or image-to-video, 2–30 seconds at 480p, 720p or 1080p.',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.REPLICATE_ALIBABA_WAN_3,
    label: 'Wan 3',
    minCost: 24,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'wan-3', owner: 'alibaba' },
    providerCostUsd: 0.07,
  },
  /**
   * HappyWan — Replicate and fal.ai list $0.05/s at 480p, $0.10/s at 720p,
   * $0.20/s at 1080p (read 2026-12-08; native audio included at no surcharge).
   * Seeded at the default 1080p rate so fallback pricing never undercharges;
   * the reviewed rate sheet quotes each resolution band per second.
   */
  {
    category: ModelCategory.VIDEO,
    cost: 150,
    costPerUnit: 30,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'Alibaba HappyWan — single-pass 2–45s video with native audio from text, first/last frames, or up to 50 reference images at 480p, 720p or 1080p.',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
    label: 'HappyWan',
    minCost: 60,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'happywan', owner: 'alibaba' },
    providerCostUsd: 0.2,
  },
  /**
   * Seedream 5 Pro — Replicate list $0.045/img (1K) / $0.09/img (2K).
   * Seed at 2K list so higher-res runs do not undercharge.
   */
  {
    category: ModelCategory.IMAGE,
    cost: 30,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'ByteDance Seedream 5 Pro — flagship image (1K/2K, up to 10 reference images).',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_5_PRO,
    label: 'Seedream 5 Pro',
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'seedream-5-pro', owner: 'bytedance' },
    providerCostUsd: 0.09,
  },
  /**
   * Seedream 5.5 text-to-image on fal — $0.03/img up to 2.61 MP, $0.0405/img
   * above (fal llms.txt, read 2026-11-21). Seeded at the 2K rate, which is
   * fal's default `auto_2K`, so 2K runs are never undercharged. Prompt only:
   * Seedream 5 Pro stays for reference-image work.
   */
  {
    category: ModelCategory.IMAGE,
    cost: 14,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'ByteDance Seedream 5.5 via fal — text-to-image up to 4.6 MP, rates above Seedream 5 Pro at less than half the price. No reference images.',
    endpoint: 'bytedance/seedream/v5.5/text-to-image',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.FAL_SEEDREAM_5_5,
    label: 'Seedream 5.5',
    provider: ModelProvider.FAL,
    providerConfig: {
      name: 'seedream/v5.5/text-to-image',
      owner: 'bytedance',
    },
    providerCostUsd: 0.0405,
  },
  /**
   * GPT Image 1.5 — still selectable via the Legacy pill. Seed at `high`
   * (the model's top OpenAPI quality band) so we never undercharge.
   */
  {
    category: ModelCategory.IMAGE,
    cost: 18,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'OpenAI GPT Image 1.5 — previous GPT Image generation and editing model.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_1_5,
    label: 'GPT Image 1.5',
    lifecycle: ModelLifecycle.LEGACY,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'gpt-image-1.5', owner: 'openai' },
    providerCostUsd: 0.053,
  },
  /**
   * GPT Image 2 — still in the main picker. Seed at `high`, its top quality band.
   */
  {
    category: ModelCategory.IMAGE,
    cost: 18,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'OpenAI GPT Image 2 — instruction-following image generation and editing.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2,
    label: 'GPT Image 2',
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'gpt-image-2', owner: 'openai' },
    providerCostUsd: 0.053,
  },
  /**
   * GPT Image 2.5 Flare — seed at OpenAPI `max` 1024×1024 (~$0.211)
   * so a missing or `auto` quality never undercharges.
   */
  {
    category: ModelCategory.IMAGE,
    cost: 70,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'OpenAI GPT Image 2.5 Flare — fastest 2.5 image model, high-quality everyday generation and editing.',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2_5_FLARE,
    label: 'GPT Image 2.5 Flare',
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'gpt-image-2.5-flare', owner: 'openai' },
    providerCostUsd: 0.211,
  },
  /**
   * GPT Image 2.5 Sunburst — same token list as Flare. Seed at `max`.
   */
  {
    category: ModelCategory.IMAGE,
    cost: 70,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.ULTRA,
    speedTier: SpeedTier.SLOW,
    description:
      'OpenAI GPT Image 2.5 Sunburst — most capable 2.5 image model for precise edits and detailed control.',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2_5_SUNBURST,
    label: 'GPT Image 2.5 Sunburst',
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'gpt-image-2.5-sunburst', owner: 'openai' },
    providerCostUsd: 0.211,
  },
  /**
   * GPT Image 2.6 Flare via fal (text-to-image only). fal bills per token and
   * has published no 2.6 per-image table, so the rate is its published 2.5
   * table (same token prices) at 1024×1024: $0.05268 at `high`, the top
   * quality fal accepts. Seeded at `high` so a missing quality never
   * undercharges. Replicate does not list 2.6.
   */
  {
    category: ModelCategory.IMAGE,
    cost: 18,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.FAST,
    description:
      'OpenAI GPT Image 2.6 Flare via fal — fast, high-quality everyday image generation.',
    endpoint: 'openai/gpt-image-2.6/flare/text-to-image',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.FAL_GPT_IMAGE_2_6_FLARE,
    label: 'GPT Image 2.6 Flare',
    provider: ModelProvider.FAL,
    providerConfig: {
      name: 'gpt-image-2.6/flare/text-to-image',
      owner: 'openai',
    },
    providerCostUsd: 0.05268,
  },
  /**
   * GPT Image 2.6 Sunburst via fal (text-to-image only). Same token prices and
   * rate basis as Flare.
   */
  {
    category: ModelCategory.IMAGE,
    cost: 18,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.ULTRA,
    speedTier: SpeedTier.SLOW,
    description:
      'OpenAI GPT Image 2.6 Sunburst via fal — precision image generation for detailed, premium work.',
    endpoint: 'openai/gpt-image-2.6/sunburst/text-to-image',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.FAL_GPT_IMAGE_2_6_SUNBURST,
    label: 'GPT Image 2.6 Sunburst',
    provider: ModelProvider.FAL,
    providerConfig: {
      name: 'gpt-image-2.6/sunburst/text-to-image',
      owner: 'openai',
    },
    providerCostUsd: 0.05268,
  },
  /**
   * MAI-Image-2.7 and 2.7 Flash via fal (page read 2026-11-24). fal bills
   * tokens: 1,024 image output tokens per megapixel, plus text and input-image
   * tokens. The rate sheet prices output per megapixel and adds a per-request
   * allowance for the prompt (and, on the edit endpoints, two source images).
   * `providerCostUsd` is the output price per megapixel (the unit the sheet
   * bills); `cost` is the credits for a default 1024x1024 image at the 1.05 MP
   * floor plus the allowance, ceil(usd / 0.003): 2.7 $0.0376 text / $0.0540
   * edit, Flash $0.0112 text / $0.0163 edit. The edit
   * endpoints take one to five source images and are separate rows because fal
   * prices and validates them apart from text-to-image. Not a default.
   */
  {
    category: ModelCategory.IMAGE,
    cost: 13,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.ULTRA,
    speedTier: SpeedTier.MEDIUM,
    description:
      'Microsoft MAI-Image-2.7 via fal — text-to-image from a prompt, up to 2048×2048.',
    endpoint: 'microsoft/mai-image-2.7/text-to-image',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.FAL_MAI_IMAGE_2_7,
    label: 'MAI-Image-2.7',
    provider: ModelProvider.FAL,
    providerConfig: { name: 'mai-image-2.7/text-to-image', owner: 'microsoft' },
    providerCostUsd: 0.034816,
  },
  {
    category: ModelCategory.IMAGE_EDIT,
    cost: 18,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.ULTRA,
    speedTier: SpeedTier.MEDIUM,
    description:
      'Microsoft MAI-Image-2.7 Edit via fal — instruction editing from one to five source images, one output at a time.',
    endpoint: 'microsoft/mai-image-2.7/edit',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.FAL_MAI_IMAGE_2_7_EDIT,
    label: 'MAI-Image-2.7 Edit',
    provider: ModelProvider.FAL,
    providerConfig: { name: 'mai-image-2.7/edit', owner: 'microsoft' },
    providerCostUsd: 0.034816,
  },
  {
    category: ModelCategory.IMAGE,
    cost: 4,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.FAST,
    description:
      'Microsoft MAI-Image-2.7 Flash via fal — fast, low-cost text-to-image, up to 2048×2048.',
    endpoint: 'microsoft/mai-image-2.7/flash/text-to-image',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.FAL_MAI_IMAGE_2_7_FLASH,
    label: 'MAI-Image-2.7 Flash',
    provider: ModelProvider.FAL,
    providerConfig: {
      name: 'mai-image-2.7/flash/text-to-image',
      owner: 'microsoft',
    },
    providerCostUsd: 0.01024,
  },
  {
    category: ModelCategory.IMAGE_EDIT,
    cost: 6,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.FAST,
    description:
      'Microsoft MAI-Image-2.7 Flash Edit via fal — fast, low-cost instruction editing from one to five source images.',
    endpoint: 'microsoft/mai-image-2.7/flash/edit',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.FAL_MAI_IMAGE_2_7_FLASH_EDIT,
    label: 'MAI-Image-2.7 Flash Edit',
    provider: ModelProvider.FAL,
    providerConfig: { name: 'mai-image-2.7/flash/edit', owner: 'microsoft' },
    providerCostUsd: 0.01024,
  },
  /**
   * Video upscaler — USD per output second (conservative mid band).
   * Not the category default (Topaz remains empty-registry fallback).
   */
  {
    category: ModelCategory.VIDEO_UPSCALE,
    cost: 250,
    costPerUnit: 50,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'ByteDance vCube video upscaler — up to 4K/60fps with scene presets (aigc/ugc/film).',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.REPLICATE_BYTEDANCE_VIDEO_UPSCALER,
    label: 'ByteDance Video Upscaler',
    minCost: 100,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'video-upscaler', owner: 'bytedance' },
    providerCostUsd: 0.05,
  },
  /**
   * Topaz video upscaler — USD per output second at 1080p/30 (reviewed rates
   * in the pricing package pick the band by target resolution and frame rate).
   * The registry seed creates a model that is not curated switched off, so
   * Topaz is listed here to stay active.
   */
  {
    category: ModelCategory.VIDEO_UPSCALE,
    // $0.0202 per second at 3.33x is 6.73, ceiled to 7 credits a second.
    cost: 35,
    costPerUnit: 7,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'Topaz video upscaler — AI upscale to 720p, 1080p or 4K at up to 60fps.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE,
    label: 'Topaz Video Upscale',
    minCost: 7,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'video-upscale', owner: 'topazlabs' },
    providerCostUsd: 0.0202,
  },
  /**
   * TRELLIS image-to-3D on Replicate. Builds a textured GLB from a photo plus
   * the eight cropped views of its angle sheet. Flat $0.081 per prediction
   * (replicate.com/firtoz/trellis, read 2026-11-09), 27 credits at the
   * platform margin. The angle sheet itself is billed as a Nano Banana Pro
   * render, so a full photo-to-GLB run is 50 + 27 = 77 credits. Reached only
   * through the 3D models API and MCP, never the generation prompt bar.
   */
  {
    category: ModelCategory.MODEL_3D,
    cost: 27,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.SLOW,
    description:
      'TRELLIS — turns a photo and its multi-angle sheet into a textured GLB. 27 credits per build.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_FIRTOZ_TRELLIS,
    label: 'TRELLIS 3D',
    lifecycle: ModelLifecycle.AVAILABLE,
    pricingType: PricingType.FLAT,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'trellis', owner: 'firtoz' },
    providerCostUsd: 0.081,
  },
  /**
   * Rodin Gen-2 image-to-3D on Replicate, the high quality tier of the 3D
   * models API. $0.40 per output (replicate.com/hyper3d/rodin, read
   * 2026-11-10), 134 credits at the platform margin, so a full high-quality
   * photo-to-GLB run is 50 + 134 = 184 credits. Reached only through the 3D
   * models API and MCP (`quality: high`), never the generation prompt bar.
   */
  {
    category: ModelCategory.MODEL_3D,
    cost: 134,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.ULTRA,
    speedTier: SpeedTier.SLOW,
    description:
      'Rodin Gen-2 — the high quality tier for photo-to-3D builds, textured GLB with PBR materials. 134 credits per build.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_HYPER3D_RODIN,
    label: 'Rodin Gen-2 3D',
    lifecycle: ModelLifecycle.AVAILABLE,
    pricingType: PricingType.FLAT,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'rodin', owner: 'hyper3d' },
    providerCostUsd: 0.4,
  },
  /**
   * HeyGen photo animation: `POST /v3/videos` with `type: image`, which
   * Avatar IV renders from an arbitrary image. HeyGen's API price table has no
   * separate image row, so it bills at the Avatar IV photo-avatar rate of
   * $2.31 per minute, $0.0385 per output second, with no resolution band
   * (help.heygen.com/en/articles/10060327-heygen-api-pricing-explained,
   * updated 2026-09-16, read 2026-10-14). The reviewed rate sheet carries the
   * same single rate with no selector, so the configured `providerCostUsd`
   * and the reviewed rate price a render identically: held at the estimated
   * clip length, settled at the duration HeyGen returns. Available, not the
   * avatar default — Avatar IV stays the recommended engine.
   */
  {
    category: ModelCategory.AVATAR,
    cost: 65,
    costPerUnit: 13,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'HeyGen Photo Avatar — animates a single photo into a talking video with Avatar IV. 13 credits per second, 65 for a 5 s clip.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.HEYGEN_AVATAR,
    label: 'HeyGen Photo Avatar',
    lifecycle: ModelLifecycle.AVAILABLE,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.HEYGEN,
    providerConfig: { name: 'avatar', owner: 'heygen' },
    providerCostUsd: 0.0385,
  },
  /**
   * HeyGen Avatar IV, the lower-cost avatar engine (Avatar 6 Turbo is the
   * catalog default). HeyGen bills per output
   * second by avatar type: $0.0385 for a photo avatar, $0.0805 for a digital
   * twin or studio avatar (pricing page, 2026-10-10). This row carries the
   * photo-avatar band; the reviewed `avatar_type` rates price each request,
   * and dispatch refuses an avatar type the sheet does not price.
   */
  {
    category: ModelCategory.AVATAR,
    cost: 65,
    costPerUnit: 13,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'HeyGen Avatar IV — talking-avatar video from a trained HeyGen look. 65 credits for a 5 s photo-avatar clip, 135 for digital twins and studio avatars.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.HEYGEN_AVATAR_IV,
    label: 'HeyGen Avatar IV',
    lifecycle: ModelLifecycle.RECOMMENDED,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.HEYGEN,
    providerConfig: { name: 'avatar-iv', owner: 'heygen' },
    providerCostUsd: 0.0385,
  },
  /**
   * HeyGen Avatar V at $0.12 per output second. HeyGen only renders it for a
   * digital-twin look whose `supported_api_engines` contain `avatar_v`.
   */
  {
    category: ModelCategory.AVATAR,
    cost: 200,
    costPerUnit: 40,
    costTier: CostTier.HIGH,
    qualityTier: QualityTier.ULTRA,
    speedTier: SpeedTier.MEDIUM,
    description:
      'HeyGen Avatar V — the highest-fidelity engine for digital-twin looks. 200 credits for a 5 s clip.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.HEYGEN_AVATAR_V,
    label: 'HeyGen Avatar V',
    lifecycle: ModelLifecycle.RECOMMENDED,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.HEYGEN,
    providerConfig: { name: 'avatar-v', owner: 'heygen' },
    providerCostUsd: 0.12,
  },
  /**
   * HeyGen Avatar 6 (`engine: { type: 'heygen-avatar-6' }`) at $0.10 per output
   * second at 1080p (HeyGen API pricing, 2026-11-17). Any look whose
   * `supported_api_engines` list it; the price does not vary by look type.
   */
  {
    category: ModelCategory.AVATAR,
    cost: 170,
    costPerUnit: 34,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.ULTRA,
    speedTier: SpeedTier.MEDIUM,
    description:
      'HeyGen Avatar 6 — HeyGen’s newest avatar engine for trained looks, rendered at 1080p. 170 credits for a 5 s clip.',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.HEYGEN_AVATAR_6,
    label: 'HeyGen Avatar 6',
    lifecycle: ModelLifecycle.RECOMMENDED,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.HEYGEN,
    providerConfig: { name: 'heygen-avatar-6', owner: 'heygen' },
    providerCostUsd: 0.1,
  },
  /**
   * HeyGen Avatar 6 Turbo (`engine: { type: 'heygen-avatar-6-turbo' }`) at
   * $0.05 per output second at 1080p (HeyGen API pricing, 2026-11-17).
   */
  {
    category: ModelCategory.AVATAR,
    cost: 85,
    costPerUnit: 17,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'HeyGen Avatar 6 Turbo — the lower-cost Avatar 6 engine for trained looks, rendered at 1080p. 85 credits for a 5 s clip.',
    isDefault: true,
    isHighlighted: true,
    key: MODEL_KEYS.HEYGEN_AVATAR_6_TURBO,
    label: 'HeyGen Avatar 6 Turbo',
    lifecycle: ModelLifecycle.RECOMMENDED,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.HEYGEN,
    providerConfig: { name: 'heygen-avatar-6-turbo', owner: 'heygen' },
    providerCostUsd: 0.05,
  },
  /**
   * HeyGen Video Translation (`POST /v3/video-translations`). Verified against
   * HeyGen's `POST /v3/pricing/estimate` (1-5 s at $0.01667/s, tapering to
   * $0.8167 at 60 s) and a live 5.24 s Spanish translation charged $0.0833
   * (2026-12-17). Seeded at the 1-5 s ceiling ($0.0167/s, 6 credits/s, 28 for
   * a 5 s clip) so platform-key translations never under-bill short clips.
   */
  {
    category: ModelCategory.VIDEO_EDIT,
    cost: 28,
    costPerUnit: 6,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'HeyGen Video Translation — dubs speech and lip-syncs an existing video into another language. 6 credits per second, 28 for a 5 s clip.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.HEYGEN_VIDEO_TRANSLATION,
    label: 'HeyGen Video Translation',
    lifecycle: ModelLifecycle.AVAILABLE,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.HEYGEN,
    providerConfig: { name: 'video-translation', owner: 'heygen' },
    providerCostUsd: 0.0167,
  },
  /**
   * HeyGen Voice (`heygen-voice-1`) on the synchronous
   * `POST /v3/models/audio/tts`. Unlike every other row, `providerCostUsd` is
   * USD per **1,000 characters** ($30 per 1M at HeyGen's list price), so
   * `cost` is the price of a 1,000-character request. Bill time counts the
   * submitted characters through the reviewed `character` rate, and dispatch
   * refuses to run without it, because a flat reading would undercharge long
   * text. HeyGen sells it at half price until 2026-10-31; we quote the list
   * price, so the promotion widens our margin and never lowers the price.
   */
  {
    category: ModelCategory.VOICE,
    cost: 10,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.FAST,
    description:
      'HeyGen Voice — speaks text of up to 5,000 characters in a HeyGen Voice clone your workspace owns. 10 credits per 1,000 characters.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.HEYGEN_VOICE,
    label: 'HeyGen Voice',
    lifecycle: ModelLifecycle.RECOMMENDED,
    pricingType: PricingType.FLAT,
    provider: ModelProvider.HEYGEN,
    providerConfig: { name: 'heygen-voice-1', owner: 'heygen' },
    providerCostUsd: 0.03,
  },
  /**
   * ElevenLabs text-to-speech, priced like HeyGen Voice: `providerCostUsd` is
   * USD per **1,000 characters** at the public API list price
   * (elevenlabs.io/pricing/api, read 2026-10-14) and `cost` is a
   * 1,000-character request. Bill time counts the submitted characters through
   * the reviewed `character` rate.
   */
  {
    category: ModelCategory.VOICE,
    cost: 27,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.ULTRA,
    speedTier: SpeedTier.MEDIUM,
    description:
      'ElevenLabs v4 — the most expressive ElevenLabs voice model, 90+ languages, up to 10,000 characters. 27 credits per 1,000 characters.',
    isDefault: true,
    isHighlighted: true,
    key: MODEL_KEYS.ELEVENLABS_V4,
    label: 'ElevenLabs v4',
    lifecycle: ModelLifecycle.RECOMMENDED,
    pricingType: PricingType.FLAT,
    provider: ModelProvider.ELEVENLABS,
    providerConfig: { name: 'eleven_v4', owner: 'elevenlabs' },
    providerCostUsd: 0.08,
  },
  /**
   * Eleven v4 Turbo: the v4 family tuned for low latency, listed at half the
   * v4 price ($0.04 per 1,000 characters, elevenlabs.io/pricing/api, read
   * 2026-11-21). Same 90+ languages. The 10,000-character limit is the
   * conservative v4 figure; the docs state none for Turbo.
   */
  {
    category: ModelCategory.VOICE,
    cost: 14,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.FAST,
    description:
      'ElevenLabs v4 Turbo — the v4 voice family at about 100 ms latency and half the price, 90+ languages, up to 10,000 characters. 14 credits per 1,000 characters.',
    isDefault: false,
    isHighlighted: true,
    key: MODEL_KEYS.ELEVENLABS_V4_TURBO,
    label: 'ElevenLabs v4 Turbo',
    lifecycle: ModelLifecycle.RECOMMENDED,
    pricingType: PricingType.FLAT,
    provider: ModelProvider.ELEVENLABS,
    providerConfig: { name: 'eleven_v4_turbo', owner: 'elevenlabs' },
    providerCostUsd: 0.04,
  },
  {
    category: ModelCategory.VOICE,
    cost: 27,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'ElevenLabs Multilingual v2 — stable long-form narration in 29 languages, up to 10,000 characters. 27 credits per 1,000 characters.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.ELEVENLABS_MULTILINGUAL_V2,
    label: 'ElevenLabs Multilingual v2',
    lifecycle: ModelLifecycle.RECOMMENDED,
    pricingType: PricingType.FLAT,
    provider: ModelProvider.ELEVENLABS,
    providerConfig: { name: 'eleven_multilingual_v2', owner: 'elevenlabs' },
    providerCostUsd: 0.08,
  },
  {
    category: ModelCategory.VOICE,
    cost: 14,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.STANDARD,
    speedTier: SpeedTier.FAST,
    description:
      'ElevenLabs Flash v2.5 — fastest and cheapest ElevenLabs voice, 32 languages, up to 40,000 characters. 14 credits per 1,000 characters.',
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.ELEVENLABS_FLASH_V2_5,
    label: 'ElevenLabs Flash v2.5',
    lifecycle: ModelLifecycle.RECOMMENDED,
    pricingType: PricingType.FLAT,
    provider: ModelProvider.ELEVENLABS,
    providerConfig: { name: 'eleven_flash_v2_5', owner: 'elevenlabs' },
    providerCostUsd: 0.04,
  },
  /**
   * Legacy. MusicGen's weights are CC-BY-NC 4.0 (facebookresearch/audiocraft,
   * Hugging Face `facebook/musicgen-large`), so output cannot be sold, and it
   * ranks last (19 of 19) on the Artificial Analysis instrumental board.
   * Kept so existing records and the Replicate prompt builder still resolve;
   * Lyria 3 Pro is the active music default.
   *
   * `endpoint` MUST carry the pinned version hash. `meta/musicgen` alone
   * resolves to `resolvePredictionTarget`'s `{ model }` form
   * (replicate.service.ts), which Replicate's predictions API only serves
   * for its own verified "official model" catalog — not every public
   * owner/name slug. Dropping the hash 404s every generation.
   */
  {
    category: ModelCategory.MUSIC,
    cost: 17,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.BASIC,
    speedTier: SpeedTier.FAST,
    description:
      'Meta MusicGen — legacy, non-commercial weights (CC-BY-NC 4.0).',
    endpoint:
      'meta/musicgen:671ac645ce5e552cc63a54a2bbff63fcf798043055d2dac5fc9e36a837eedcfb',
    isActive: false,
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.REPLICATE_META_MUSICGEN,
    label: 'MusicGen',
    lifecycle: ModelLifecycle.LEGACY,
    provider: ModelProvider.REPLICATE,
    providerConfig: { name: 'musicgen', owner: 'meta' },
    providerCostUsd: 0.05,
  },
  /**
   * fal.ai — https://fal.ai/models/fal-ai/elevenlabs/music ($0.60 per output
   * minute, rounded up to the next minute). Seeded inactive until an operator
   * turns it on. Runs through the existing fal integration (`FalService`).
   *
   * LEGAL HOLD: the ElevenLabs Music Terms (updated 2026-10-09) mark every
   * self-serve tier "Model Resale Prohibited" and clause 4.3 bars "offering
   * any Music Model alongside third-party models", which the router does.
   * Keep it off and out of the quality picks until that is cleared.
   */
  {
    category: ModelCategory.MUSIC,
    cost: 200,
    costPerUnit: 4,
    costTier: CostTier.MEDIUM,
    qualityTier: QualityTier.ULTRA,
    speedTier: SpeedTier.SLOW,
    description:
      'ElevenLabs Music via fal — full compositions with vocals and lyrics, 10s-90s.',
    endpoint: MODEL_KEYS.FAL_ELEVENLABS_MUSIC,
    isActive: false,
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.FAL_ELEVENLABS_MUSIC,
    label: 'Eleven Music',
    minCost: 200,
    pricingType: PricingType.PER_SECOND,
    provider: ModelProvider.FAL,
    providerConfig: { name: 'music', owner: 'elevenlabs' },
    providerCostUsd: 0.01,
  },
  /**
   * fal.ai — https://fal.ai/models/fal-ai/lyria3/pro ($0.08 per audio,
   * verified on the fal page 2026-10-10). Active music default: rank 5 on the
   * Artificial Analysis instrumental board (Elo 1078). Every track carries a
   * SynthID watermark; Google's API terms say it will not claim ownership of
   * the output. No Lyria-specific commercial-use section was found, so
   * confirm the terms before selling.
   */
  {
    category: ModelCategory.MUSIC,
    cost: 27,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.ULTRA,
    speedTier: SpeedTier.MEDIUM,
    description:
      'Google Lyria 3 Pro via fal — full songs with vocals, lyrics, and multi-language support, up to 90s.',
    endpoint: MODEL_KEYS.FAL_LYRIA3_PRO,
    isActive: true,
    isDefault: true,
    isHighlighted: false,
    key: MODEL_KEYS.FAL_LYRIA3_PRO,
    label: 'Lyria 3 Pro',
    provider: ModelProvider.FAL,
    providerConfig: { name: 'pro', owner: 'lyria3' },
    providerCostUsd: 0.08,
  },
  /**
   * Mureka platform API — https://platform.mureka.ai/docs/api/operations/post-v1-song-generate.html
   * (official direct API, ~$0.045/song per published prepaid-credit tiers).
   * Direct integration (`MurekaService`, not fal/Replicate) configured via
   * `MUREKA_API_KEY` / `MUREKA_API_BASE_URL` / `MUREKA_MODEL`. Seeded
   * inactive until an operator verifies one paid generation per endpoint.
   */
  {
    category: ModelCategory.MUSIC,
    cost: 15,
    costTier: CostTier.LOW,
    qualityTier: QualityTier.HIGH,
    speedTier: SpeedTier.MEDIUM,
    description:
      'Mureka V9 — lyrics-first song generation via a direct API integration, up to 90s.',
    isActive: false,
    isDefault: false,
    isHighlighted: false,
    key: MODEL_KEYS.MUREKA_V9,
    label: 'Mureka V9',
    provider: ModelProvider.MUREKA,
    providerConfig: { name: 'v9', owner: 'mureka' },
    providerCostUsd: 0.045,
  },
] as const;
