import type { ModelPrices } from './model-prices';

/** Made-up prices for tests, unlike any real one. */
export const SAMPLE_MODEL_PRICES: ModelPrices = {
  avatar4s: { maxCredits: 77, minCredits: 33 },
  image1kTo2k: { maxCredits: 19, minCredits: 11 },
  image4k: { maxCredits: 123, minCredits: 123 },
  markupPercent: 42,
  video8s: { maxCredits: 1_234, minCredits: 88 },
  voice1kCharacters: { maxCredits: 9, minCredits: 5 },
};
