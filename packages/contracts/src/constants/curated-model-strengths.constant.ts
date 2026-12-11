import { MODEL_KEYS } from './model-keys.constant';
import type { ModelStrength } from './model-strengths.constant';

/**
 * What each curated image and video model is strong at, for Auto routing.
 *
 * A strength is listed only where the provider's own pages say so (read
 * 2026-12-11), never from a third-party review. A model with no entry here has
 * no provider statement that fits the vocabulary; it still gets whatever the
 * provider schema shows, and an operator can set strengths in admin (an edited
 * list is never overwritten by the seed).
 *
 * Sources, one per row:
 * - Nano Banana 3: Google's announcement, "Render crisp, legible text, or
 *   translate copy inside existing visuals."
 * - FLUX.3: Black Forest Labs' announcement, "is able to render high-accuracy
 *   text in multiple languages" (from preliminary evaluations).
 * - Seedream 5 Pro: ByteDance's launch material as published by the ComfyUI
 *   team, accurate in-image text across 14 languages, portrait identity and
 *   realism preserved across edits, product features and colours kept stable.
 * - GPT Image 2.6 Flare: OpenAI's launch post, "improves layout quality for
 *   posters, product imagery, and other professional visuals."
 * - Kling 4.0: Kling's own comparison page, tracking and orbit shots, and
 *   "21:9 ultrawide output for more cinematic compositions."
 */
export const CURATED_MODEL_STRENGTHS: Readonly<
  Record<string, readonly ModelStrength[]>
> = {
  [MODEL_KEYS.FAL_GPT_IMAGE_2_6_FLARE]: ['product'],
  [MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE]: ['text-rendering'],
  [MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_5_PRO]: [
    'portrait',
    'product',
    'text-rendering',
  ],
  [MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3]: ['text-rendering'],
  [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4]: ['cinematic'],
};
