import {
  CLOUD_QUALITY_IMAGE_MODEL_KEY,
  NANO_BANANA_DEFAULT_RESOLUTION,
  ONBOARDING_CAMPAIGN_IMAGE_SLOTS,
  ONBOARDING_MAX_DRAFT_ROUNDS,
  ONBOARDING_MAX_MEDIA_RETRIES,
} from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';
import { ONBOARDING_STARTER_PACK } from './checkout-offers';
import {
  applyMargin,
  DEFAULT_GENERATION_MARGIN_MULTIPLIER,
} from './plans-pricing';
import { findReviewedRateSheetEntry } from './reviewed-rates';

/**
 * What the paid trial's fixed first run costs, derived from the reviewed rate
 * sheet instead of guessed (#12760). A run is one master image plus one
 * derived image per channel slot, each generated on the hosted production
 * image model at the standard tier. This is the code-side figure: compare it
 * with the ledger of one real onboarding before a release.
 */
const IMAGES_PER_RUN = 1 + ONBOARDING_CAMPAIGN_IMAGE_SLOTS.length;
const TRIAL_CREDITS =
  ONBOARDING_STARTER_PACK.credits + (ONBOARDING_STARTER_PACK.bonus ?? 0);

function firstRunImageCredits(): number {
  const entry = findReviewedRateSheetEntry(
    'replicate',
    CLOUD_QUALITY_IMAGE_MODEL_KEY,
  );
  const tier = NANO_BANANA_DEFAULT_RESOLUTION[CLOUD_QUALITY_IMAGE_MODEL_KEY];
  const rate = entry?.rates.find((item) => item.when?.resolution === tier);
  if (!rate) throw new Error('The first-run image model has no reviewed rate');
  return applyMargin(rate.unitPriceUsd, DEFAULT_GENERATION_MARGIN_MULTIPLIER);
}

describe('paid trial first-run cost', () => {
  it('buys 1,000 credits with the $5 start', () => {
    expect(TRIAL_CREDITS).toBe(1_000);
  });

  it('charges 6 credits for one first-run image', () => {
    expect(firstRunImageCredits()).toBe(6);
  });

  it('spends 24 credits on the four images of one run', () => {
    expect(IMAGES_PER_RUN).toBe(4);
    expect(IMAGES_PER_RUN * firstRunImageCredits()).toBe(24);
  });

  it('leaves the trial intact when every round and media retry is used', () => {
    const worstCaseImages =
      ONBOARDING_MAX_DRAFT_ROUNDS *
      IMAGES_PER_RUN *
      (1 + ONBOARDING_MAX_MEDIA_RETRIES);
    const worstCaseCredits = worstCaseImages * firstRunImageCredits();

    expect(worstCaseCredits).toBe(144);
    expect(worstCaseCredits).toBeLessThan(TRIAL_CREDITS / 2);
  });
});
