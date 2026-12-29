/**
 * What Replicate charges Genfeed for one image from an organization's trained
 * model, a version produced by `replicate/fast-flux-trainer`. Replicate lists
 * no per-image price for trained versions, so the rate is the measured cost of
 * one run. The configured generation margin applies at quote time.
 */
export const TRAINED_MODEL_IMAGE_RATE = {
  sourceUrl: 'https://replicate.com/pricing',
  unitPriceUsd: 0.025,
  verifiedAt: '2026-12-21',
} as const;
