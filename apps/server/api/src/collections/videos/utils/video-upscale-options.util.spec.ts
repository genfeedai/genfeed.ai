import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { normalizeModelProviderQuoteRequest } from '@api/helpers/utils/credits/model-provider-quote-request.util';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { ModelBillablePricingProfile } from '@genfeedai/contracts/interfaces';
import {
  quoteModelBillablePricing,
  REVIEWED_RATE_SHEET_ENTRIES,
} from '@genfeedai/pricing';
import { describe, expect, it } from 'vitest';
import {
  isVideoUpscaleModel,
  videoUpscalePricingInput,
} from './video-upscale-options.util';

/** The checked-in reviewed tariff of a Replicate endpoint, as the catalog serves it. */
function reviewedProfile(
  key: string,
  endpoint: string,
): ModelBillablePricingProfile {
  const entry = REVIEWED_RATE_SHEET_ENTRIES.find(
    (item) => item.endpoint === endpoint,
  );
  if (!entry) throw new Error(`missing reviewed tariff for ${endpoint}`);
  return billableProfile({
    key,
    requiredSelectorKeys: [
      ...new Set(entry.rates.flatMap((rate) => Object.keys(rate.when))),
    ],
    requiresReviewedRates: true,
    rateVersion: 'test',
    reviewedPricing: {
      currency: 'USD',
      rates: entry.rates,
      reviewStatus: 'approved',
      sourceUrl: entry.sourceUrl,
      variantRules: entry.variantRules,
      verifiedAt: entry.verifiedAt,
      version: 'test',
    },
  });
}

/** Prices an upscale the way the quote route and the credits guard do. */
function quoteUpscale(
  profile: ModelBillablePricingProfile,
  duration: number,
  targetFps: number,
  targetResolution: string,
) {
  const { providerInput, selectors } = videoUpscalePricingInput(
    profile.key,
    targetFps,
    targetResolution,
  );
  return quoteModelBillablePricing(
    profile,
    normalizeModelProviderQuoteRequest(profile, profile.key, {
      duration,
      outputs: 1,
      providerInput,
      requests: 1,
      selectors,
    }),
    1,
    '2026-12-07T00:00:00.000Z',
    { kind: 'dispatch', input: providerInput },
  );
}

describe('video upscale pricing input', () => {
  it('names both upscalers as video upscale models', () => {
    expect(isVideoUpscaleModel(MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE)).toBe(
      true,
    );
    expect(
      isVideoUpscaleModel(MODEL_KEYS.REPLICATE_BYTEDANCE_VIDEO_UPSCALER),
    ).toBe(true);
    expect(isVideoUpscaleModel(MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE)).toBe(
      false,
    );
  });

  it('sends the ByteDance standard tier, as the dispatch does', () => {
    expect(
      videoUpscalePricingInput(
        MODEL_KEYS.REPLICATE_BYTEDANCE_VIDEO_UPSCALER,
        30,
        '1080p',
      ).providerInput,
    ).toEqual({
      processing_type: 'standard',
      target_fps: 30,
      target_resolution: '1080p',
    });
  });

  it('prices the ByteDance upscaler from the reviewed tariff', () => {
    const profile = reviewedProfile(
      MODEL_KEYS.REPLICATE_BYTEDANCE_VIDEO_UPSCALER,
      'bytedance/video-upscaler',
    );
    const up30 = quoteUpscale(profile, 5, 30, '1080p');
    const above30 = quoteUpscale(profile, 5, 60, '1080p');

    expect(up30.status).toBe('priced');
    expect(above30.status).toBe('priced');
    if (up30.status === 'priced' && above30.status === 'priced') {
      expect(up30.snapshot.credits).toBeGreaterThan(0);
      expect(above30.snapshot.credits).toBeGreaterThan(up30.snapshot.credits);
    }
  });

  it('cannot price the ByteDance upscaler without the dispatch input', () => {
    const profile = reviewedProfile(
      MODEL_KEYS.REPLICATE_BYTEDANCE_VIDEO_UPSCALER,
      'bytedance/video-upscaler',
    );
    const quote = quoteModelBillablePricing(
      profile,
      normalizeModelProviderQuoteRequest(profile, profile.key, {
        outputs: 1,
        requests: 1,
      }),
      1,
      '2026-12-07T00:00:00.000Z',
    );

    expect(quote).toMatchObject({
      reason: 'Variant pricing requires dispatched provider input',
      status: 'unresolved',
    });
  });

  it('keeps pricing Topaz per second at the target options', () => {
    const profile = reviewedProfile(
      MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE,
      'topazlabs/video-upscale',
    );
    const short = quoteUpscale(profile, 5, 30, '1080p');
    const long = quoteUpscale(profile, 10, 30, '1080p');

    expect(short.status).toBe('priced');
    expect(long.status).toBe('priced');
    if (short.status === 'priced' && long.status === 'priced') {
      expect(long.snapshot.credits).toBeGreaterThan(short.snapshot.credits);
    }
  });
});
