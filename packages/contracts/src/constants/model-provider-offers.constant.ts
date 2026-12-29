import { MODEL_KEYS } from './model-keys.constant';

export const KLING_45_OFFER = {
  modelKey: MODEL_KEYS.FAL_KLING_V4_5_PREVIEW,
  executionModelKey: 'kwaivgi/kling-v4.5-preview',
  provider: 'replicate',
  endpoint: 'kwaivgi/kling-v4.5-preview',
} as const;

export const LYRIA_PRO_OFFER = {
  modelKey: MODEL_KEYS.FAL_LYRIA3_PRO,
  executionModelKey: 'google/lyria-3-pro',
  provider: 'replicate',
  endpoint: 'google/lyria-3-pro',
} as const;

export const HEYGEN_VIDEO_OFFER = {
  modelKey: MODEL_KEYS.FAL_HEYGEN_VIDEO,
  executionModelKey: MODEL_KEYS.HEYGEN_VIDEO,
  provider: 'heygen',
  endpoint: MODEL_KEYS.HEYGEN_VIDEO,
} as const;

export const GPT_IMAGE_26_OFFERS = [
  // Same OpenAI model and text input on both. Replicate bills more per picture
  // than fal, so it only runs when fal refuses (pages read 2026-12-28).
  {
    modelKey: MODEL_KEYS.FAL_GPT_IMAGE_2_6_FLARE,
    executionModelKey: 'openai/gpt-image-2.6-flare',
    provider: 'replicate',
    endpoint: 'openai/gpt-image-2.6-flare',
  },
  {
    modelKey: MODEL_KEYS.FAL_GPT_IMAGE_2_6_SUNBURST,
    executionModelKey: 'openai/gpt-image-2.6-sunburst',
    provider: 'replicate',
    endpoint: 'openai/gpt-image-2.6-sunburst',
  },
] as const;

/**
 * Same Google and Black Forest Labs models on fal, which splits them by task
 * (fal OpenAPI read 2026-12-29). A registration belongs to one logical model,
 * so fal's FLUX.3 edit endpoint backs FLUX.3 Edit, and FLUX.3 with reference
 * images stays on Replicate.
 */
export const FAL_IMAGE_STANDBY_OFFERS = {
  NANO_BANANA_PRO_TEXT: {
    modelKey: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO,
    executionModelKey: 'fal-ai/nano-banana-pro',
    provider: 'fal',
    endpoint: 'fal-ai/nano-banana-pro',
  },
  NANO_BANANA_PRO_EDIT: {
    modelKey: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO,
    executionModelKey: 'fal-ai/nano-banana-pro/edit',
    provider: 'fal',
    endpoint: 'fal-ai/nano-banana-pro/edit',
  },
  FLUX_3_TEXT: {
    modelKey: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE,
    executionModelKey: 'fal/blackforestlabs/flux-3/text-to-image',
    provider: 'fal',
    endpoint: 'blackforestlabs/flux-3/text-to-image',
  },
  FLUX_3_EDIT: {
    modelKey: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE_EDIT,
    executionModelKey: 'fal/blackforestlabs/flux-3/edit-image',
    provider: 'fal',
    endpoint: 'blackforestlabs/flux-3/edit-image',
  },
} as const;

/**
 * Offers that only take work the model's own provider refused. They never win
 * on price, so adding one does not change what a customer pays.
 */
export const STANDBY_OFFERS = [
  ...GPT_IMAGE_26_OFFERS,
  ...Object.values(FAL_IMAGE_STANDBY_OFFERS),
] as const;

export function isStandbyOffer(
  modelKey: string,
  executionModelKey: string,
): boolean {
  return STANDBY_OFFERS.some(
    (offer) =>
      offer.modelKey === modelKey &&
      offer.executionModelKey === executionModelKey,
  );
}

export const MEDIA_OFFERS = {
  KLING_V4_TEXT: {
    modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    executionModelKey: 'fal/kling/v4/text-to-video',
    provider: 'fal',
    endpoint: 'kling/v4/text-to-video',
  },
  KLING_V4_FLASH_TEXT: {
    modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
    executionModelKey: 'fal/kling/v4/flash/text-to-video',
    provider: 'fal',
    endpoint: 'kling/v4/flash/text-to-video',
  },
  H3_TEXT: {
    modelKey: MODEL_KEYS.REPLICATE_MINIMAX_H3,
    executionModelKey: 'fal/minimax/h3/text-to-video',
    provider: 'fal',
    endpoint: 'minimax/h3/text-to-video',
  },
  KLING_V4_IMAGE: {
    modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    executionModelKey: 'fal/kling/v4/image-to-video',
    provider: 'fal',
    endpoint: 'kling/v4/image-to-video',
  },
  KLING_V4_FLASH_IMAGE: {
    modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
    executionModelKey: 'fal/kling/v4/flash/image-to-video',
    provider: 'fal',
    endpoint: 'kling/v4/flash/image-to-video',
  },
  H3_IMAGE: {
    modelKey: MODEL_KEYS.REPLICATE_MINIMAX_H3,
    executionModelKey: 'fal/minimax/h3/image-to-video',
    provider: 'fal',
    endpoint: 'minimax/h3/image-to-video',
  },
  GEMINI_OMNI_FLASH: {
    modelKey: MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH,
    executionModelKey: 'google/gemini-omni-1.2-flash',
    provider: 'replicate',
    endpoint: 'google/gemini-omni-1.2-flash',
  },
  // Same ByteDance model on both (Replicate page and schema read 2026-12-28).
  // Replicate bills per second and is cheaper at 720p and 4K, but has no 1080p.
  SEEDANCE_2_6: {
    modelKey: MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_6,
    executionModelKey: 'bytedance/seedance-2.6',
    provider: 'replicate',
    endpoint: 'bytedance/seedance-2.6',
  },
} as const;

export const REVIEWED_MEDIA_OFFERS = Object.values(MEDIA_OFFERS);

/** Reviewed equivalence, never inferred from display labels. */
export const MODEL_PROVIDER_ASSOCIATIONS = [
  KLING_45_OFFER,
  HEYGEN_VIDEO_OFFER,
  LYRIA_PRO_OFFER,
  ...REVIEWED_MEDIA_OFFERS,
  ...STANDBY_OFFERS,
  {
    modelKey: 'bytedance/seedance-2.0',
    executionModelKey: 'beatapi/seedance-2',
    provider: 'beatapi',
    endpoint: 'seedance-2',
  },
  {
    modelKey: 'bytedance/seedance-2.0-fast',
    executionModelKey: 'beatapi/seedance-2-fast',
    provider: 'beatapi',
    endpoint: 'seedance-2-fast',
  },
  {
    modelKey: 'bytedance/seedance-2.0-mini',
    executionModelKey: 'beatapi/seedance-2-mini',
    provider: 'beatapi',
    endpoint: 'seedance-2-mini',
  },
  {
    modelKey: 'bytedance/seedance-2.5',
    executionModelKey: 'beatapi/seedance-2.5',
    provider: 'beatapi',
    endpoint: 'seedance-2.5',
  },
  {
    modelKey: 'minimax/h3',
    executionModelKey: 'beatapi/minimax-h3',
    provider: 'beatapi',
    endpoint: 'minimax-h3',
  },
  // Seedance on Fliq, reviewed against letsfliq.com/docs and
  // letsfliq.com/models. These offers compete on price once the Fliq routing
  // switch is on. The input adapter declines what Fliq cannot serve at the
  // reviewed rates: reference video and a seed.
  {
    modelKey: 'bytedance/seedance-2.5',
    executionModelKey: 'fliq/seedance-2-5',
    provider: 'fliq',
    endpoint: 'dreamina-seedance-2-5-260628',
  },
  {
    modelKey: 'bytedance/seedance-2.0',
    executionModelKey: 'fliq/seedance-2-0',
    provider: 'fliq',
    endpoint: 'dreamina-seedance-2-0-260128',
  },
  {
    modelKey: 'bytedance/seedance-2.0-fast',
    executionModelKey: 'fliq/seedance-2-0-fast',
    provider: 'fliq',
    endpoint: 'dreamina-seedance-2-0-fast-260128',
  },
  {
    modelKey: 'bytedance/seedance-2.0-mini',
    executionModelKey: 'fliq/seedance-2-0-mini',
    provider: 'fliq',
    endpoint: 'dreamina-seedance-2-0-mini-260615',
  },
  // Kling 3.0 on fal: one endpoint per tier (Replicate's `mode`) and per text
  // or image start, reviewed against fal's OpenAPI and Replicate's schema
  // (2026-11-04). The input adapter refuses an offer whose tier or start does
  // not match the request, so only the matching endpoint is ever quoted. 4K
  // stays on Replicate: fal charges the same flat rate there.
  {
    modelKey: 'kwaivgi/kling-v3-video',
    executionModelKey: 'fal-ai/kling-video/v3/pro',
    provider: 'fal',
    endpoint: 'fal-ai/kling-video/v3/pro/text-to-video',
  },
  {
    modelKey: 'kwaivgi/kling-v3-video',
    executionModelKey: 'fal-ai/kling-video/v3/pro/image-to-video',
    provider: 'fal',
    endpoint: 'fal-ai/kling-video/v3/pro/image-to-video',
  },
  {
    modelKey: 'kwaivgi/kling-v3-video',
    executionModelKey: 'fal-ai/kling-video/v3/standard/text-to-video',
    provider: 'fal',
    endpoint: 'fal-ai/kling-video/v3/standard/text-to-video',
  },
  {
    modelKey: 'kwaivgi/kling-v3-video',
    executionModelKey: 'fal-ai/kling-video/v3/standard/image-to-video',
    provider: 'fal',
    endpoint: 'fal-ai/kling-video/v3/standard/image-to-video',
  },
  {
    // Both are Google's Nano Banana 2 (fal describes its endpoint as such,
    // checked 2026-11-01). fal's text-to-image endpoint has no reference-image
    // input, so a request with reference images stays on Replicate.
    modelKey: 'google/nano-banana-2',
    executionModelKey: 'fal-ai/nano-banana-2',
    provider: 'fal',
    endpoint: 'fal-ai/nano-banana-2',
  },
  {
    // Both are Recraft V4 Pro text-to-image at a flat $0.25 per image.
    modelKey: 'recraft-ai/recraft-v4-pro',
    executionModelKey: 'fal-ai/recraft/v4/pro',
    provider: 'fal',
    endpoint: 'fal-ai/recraft/v4/pro/text-to-image',
  },
  {
    // Both are PixVerse V6 text-to-video; fal prices by resolution and audio
    // per second from its model page. fal's text endpoint has no image input,
    // so an image-to-video request stays on Replicate.
    modelKey: 'pixverse/pixverse-v6',
    executionModelKey: 'fal-ai/pixverse/v6',
    provider: 'fal',
    endpoint: 'fal-ai/pixverse/v6/text-to-video',
  },
  // Seedream 5.5 on Fliq, text-to-image only. References and a seed stay on
  // fal, as do ratios and sizes outside Fliq's 1K, 1.5K and 2K tiers.
  {
    modelKey: 'fal-ai/seedream-5.5',
    executionModelKey: 'fliq/seedream-5-5',
    provider: 'fliq',
    endpoint: 'dola-seedream-5-5-261028',
  },
  // HappyWan on fal: split by task (text-to-video, image-to-video with
  // start/end frames, reference-to-video with reference images), reviewed
  // against fal's live OpenAPI and Replicate's schema (2026-12-08). Both list
  // $0.05 / $0.10 / $0.20 per second at 480p / 720p / 1080p with audio
  // included, so whichever provider is cheaper or active wins and the other
  // serves as automatic fallback.
  {
    modelKey: 'alibaba/happywan',
    executionModelKey: 'fal/alibaba/happy-wan/text-to-video',
    provider: 'fal',
    endpoint: 'alibaba/happy-wan/text-to-video',
  },
  {
    modelKey: 'alibaba/happywan',
    executionModelKey: 'fal/alibaba/happy-wan/image-to-video',
    provider: 'fal',
    endpoint: 'alibaba/happy-wan/image-to-video',
  },
  {
    modelKey: 'alibaba/happywan',
    executionModelKey: 'fal/alibaba/happy-wan/reference-to-video',
    provider: 'fal',
    endpoint: 'alibaba/happy-wan/reference-to-video',
  },
  // FLUX.1 [schnell] on fal: reviewed against fal's live OpenAPI and
  // fal.ai/models/fal-ai/flux/schnell ($0.003/MP, 2026-12-09).
  {
    modelKey: 'black-forest-labs/flux-schnell',
    executionModelKey: 'fal-ai/flux/schnell',
    provider: 'fal',
    endpoint: 'fal-ai/flux/schnell',
  },
  // FLUX.2 Klein 4B on fal: reviewed against fal's live OpenAPI and
  // fal.ai/models/fal-ai/flux-2/klein/4b ($0.005/MP, 2026-12-14).
  {
    modelKey: 'black-forest-labs/flux-2-klein-4b',
    executionModelKey: 'fal-ai/flux-2/klein/4b',
    provider: 'fal',
    endpoint: 'fal-ai/flux-2/klein/4b',
  },
  // MiniMax Hailuo 2.3 Fast (768p image-to-video) on fal: reviewed against
  // fal's live OpenAPI and model page ($0.19 for 6s, $0.32 for 10s, 2026-12-09).
  {
    modelKey: 'minimax/hailuo-2.3-fast',
    executionModelKey: 'fal-ai/minimax/hailuo-2.3-fast/standard/image-to-video',
    provider: 'fal',
    endpoint: 'fal-ai/minimax/hailuo-2.3-fast/standard/image-to-video',
  },
  // Sync Lipsync 2 on fal: reviewed against fal's live OpenAPI and model page
  // ($3.00/min = $0.05/s, matching Replicate, 2026-12-09).
  {
    modelKey: 'sync/lipsync-2',
    executionModelKey: 'fal-ai/sync-lipsync/v2',
    provider: 'fal',
    endpoint: 'fal-ai/sync-lipsync/v2',
  },
] as const;
