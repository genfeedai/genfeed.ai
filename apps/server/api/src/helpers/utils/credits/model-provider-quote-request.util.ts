import {
  assertSeedanceNativeOutputQuote,
  type SeedanceNativeOutputQuoteEvidence,
} from '@api/collections/videos/services/seedance-native-output-quote.util';
import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import type {
  ModelBillablePricingProfile,
  ModelBillableQuoteRequest,
} from '@genfeedai/contracts/interfaces';

import { resolveVariantSelectors, variantRuleFields } from '@genfeedai/pricing';

const DECIMAL_NUMBER_PATTERN = /^\d+(?:\.\d+)?$/;
const SEEDANCE_FAL_MODEL_URL_PATTERN =
  /^https:\/\/fal\.ai\/models\/(?:bytedance\/seedance-2\.[056](?:\/(?:fast|mini|us))?|fal-ai\/bytedance\/seedance\/v1(?:\.5)?\/pro(?:\/fast)?)\/(?:text-to-video|image-to-video|reference-to-video)$/;
const DIGITS_ONLY_PATTERN = /^\d+$/;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;

// fal's published Seedance output sizes. Unknown/automatic shapes must not be
// priced using the caller's canvas dimensions.
const SEEDANCE_DIMENSIONS: Readonly<
  Record<string, Readonly<Record<string, readonly [number, number]>>>
> = {
  '480p': {
    '21:9': [992, 432],
    '16:9': [864, 496],
    '4:3': [752, 560],
    '1:1': [640, 640],
    '3:4': [560, 752],
    '9:16': [496, 864],
  },
  '720p': {
    '21:9': [1470, 630],
    '16:9': [1280, 720],
    '4:3': [1112, 834],
    '1:1': [960, 960],
    '3:4': [834, 1112],
    '9:16': [720, 1280],
  },
  '1080p': { '16:9': [1920, 1080] },
};

// fal does not publish Seedance 2.6 output sizes. These follow the family's
// sizes; `auto` and unlisted ratios are quoted at the largest size for the
// resolution, so the estimate never falls below the bill.
const SEEDANCE_2_6_FAL_MODEL_URL_PREFIX =
  'https://fal.ai/models/bytedance/seedance-2.6/';
const SEEDANCE_2_6_DIMENSIONS: typeof SEEDANCE_DIMENSIONS = {
  '720p': SEEDANCE_DIMENSIONS['720p'],
  '1080p': {
    '21:9': [2206, 946],
    '16:9': [1920, 1080],
    '4:3': [1664, 1248],
    '1:1': [1440, 1440],
    '3:4': [1248, 1664],
    '9:16': [1080, 1920],
  },
  '4k': { '21:9': [4412, 1892], '16:9': [3840, 2160], '9:16': [2160, 3840] },
};
const SEEDANCE_2_6_LARGEST_DIMENSIONS: Readonly<
  Record<string, readonly [number, number]>
> = {
  '720p': [1112, 834],
  '1080p': [2206, 946],
  '4k': [4412, 1892],
};

function seedanceDimensions(
  sourceUrl: string,
  resolution: unknown,
  aspect: unknown,
): readonly [number, number] | undefined {
  if (typeof resolution !== 'string' || typeof aspect !== 'string')
    return undefined;
  if (sourceUrl.startsWith(SEEDANCE_2_6_FAL_MODEL_URL_PREFIX))
    return (
      SEEDANCE_2_6_DIMENSIONS[resolution]?.[aspect] ??
      SEEDANCE_2_6_LARGEST_DIMENSIONS[resolution]
    );
  return SEEDANCE_DIMENSIONS[resolution]?.[aspect];
}

// Providers that bill input megapixels (FLUX.2 klein, dev, flex) are not told
// the reference sizes at dispatch. Quote the allowance their catalog flat rows
// were sized for: up to five references totalling about 9 MP.
const UNMEASURED_INPUT_MEGAPIXELS = 9;

/** Shared price-relevant input projection; runtime validation supplies its frozen pricing profile. */
export function normalizeModelProviderQuoteRequest(
  profile: ModelBillablePricingProfile,
  modelKey: string,
  input: ModelCreditQuoteInput,
  nativeOutput?: SeedanceNativeOutputQuoteEvidence,
): ModelBillableQuoteRequest {
  const {
    organizationId: _organizationId,
    providerInput,
    provider,
    ...quantities
  } = input;
  const selectorKeys = new Set([
    ...profile.requiredSelectorKeys,
    ...(profile.reviewedPricing?.invariantSelectors ?? []),
    ...(profile.reviewedPricing?.rates.flatMap((rate) =>
      Object.keys(rate.when),
    ) ?? []),
  ]);
  if (profile.reviewedPricing) {
    quantities.selectors = Object.fromEntries(
      Object.entries(quantities.selectors ?? {}).filter(([key]) =>
        selectorKeys.has(key),
      ),
    );
  }
  if (providerInput) {
    const rules = profile.reviewedPricing?.variantRules;
    const ruleKeys = new Set(rules?.map((rule) => rule.selectorKey) ?? []);
    const ruleFields = variantRuleFields(rules ?? []);
    for (const key of ruleFields) {
      if (!ruleKeys.has(key) && quantities.selectors)
        delete quantities.selectors[key];
    }
    const resolved = rules
      ? resolveVariantSelectors(
          rules,
          { kind: 'dispatch', input: providerInput },
          quantities.selectors,
        )
      : undefined;
    const selectors =
      resolved?.status === 'ok'
        ? { ...resolved.selectors }
        : { ...quantities.selectors };
    for (const key of selectorKeys) {
      if (ruleKeys.has(key) || ruleFields.has(key)) continue;
      const value =
        providerInput[key] ??
        (key === 'audio'
          ? providerInput.generate_audio
          : key === 'generate_audio'
            ? providerInput.audio
            : undefined);
      if (
        typeof value === 'string' ||
        typeof value === 'boolean' ||
        (typeof value === 'number' && Number.isFinite(value))
      )
        selectors[key] = value;
    }
    quantities.selectors = selectors;
    for (const key of ['duration', 'height', 'width'] as const) {
      const value =
        providerInput[key] ??
        (key === 'duration' ? providerInput.seconds : undefined);
      const number =
        typeof value === 'string' && DECIMAL_NUMBER_PATTERN.test(value)
          ? Number(value)
          : value;
      if (typeof number === 'number' && Number.isFinite(number) && number > 0)
        quantities[key] = number;
    }
  }
  // Replicate (MiniMax H3) and fal (Muse Video 2 continue/video-to-video) bill
  // input video seconds alongside output seconds. Dispatch supplies measured
  // seconds; a request without any video input bills none, and a request with
  // a video input but no measurement stays unresolved rather than undercharging.
  if (
    (profile.provider === 'replicate' || profile.provider === 'fal') &&
    quantities.inputDuration === undefined &&
    profile.reviewedPricing?.rates.some((rate) => rate.unit === 'input-second')
  ) {
    const hasVideoInput =
      (Array.isArray(providerInput?.reference_video_urls) &&
        providerInput.reference_video_urls.length > 0) ||
      (Array.isArray(providerInput?.video_urls) &&
        providerInput.video_urls.length > 0) ||
      (typeof providerInput?.video_url === 'string' &&
        providerInput.video_url.length > 0) ||
      (typeof providerInput?.base_video === 'string' &&
        providerInput.base_video.length > 0);
    if (!hasVideoInput) quantities.inputDuration = 0;
  }
  if (
    quantities.inputMegapixels === undefined &&
    profile.reviewedPricing?.rates.some(
      (rate) => rate.unit === 'input-megapixel',
    )
  )
    quantities.inputMegapixels = UNMEASURED_INPUT_MEGAPIXELS;
  const nativeVideoRates =
    profile.reviewedPricing?.rates.filter(
      (rate) =>
        rate.unit === 'video-token' || rate.unit === 'input-video-token',
    ) ?? [];
  if (nativeVideoRates.length && profile.provider === 'fal') {
    // Quantity evidence comes from the prepared request, never the UI estimate.
    delete quantities.width;
    delete quantities.height;
    delete quantities.duration;
    delete quantities.framesPerSecond;
    const source = profile.reviewedPricing?.sourceUrl ?? '';
    if (SEEDANCE_FAL_MODEL_URL_PATTERN.test(source) && providerInput) {
      const dimensions = seedanceDimensions(
        source,
        providerInput.resolution,
        providerInput.aspect_ratio,
      );
      if (dimensions) [quantities.width, quantities.height] = dimensions;
      if (nativeOutput) {
        if (source !== `https://fal.ai/models/${nativeOutput.endpoint}`)
          throw new Error(
            'Native output evidence differs from the reviewed tariff endpoint',
          );
        assertSeedanceNativeOutputQuote(providerInput, nativeOutput);
        quantities.width = nativeOutput.width;
        quantities.height = nativeOutput.height;
      }
      const seconds =
        typeof providerInput.duration === 'string' &&
        DIGITS_ONLY_PATTERN.test(providerInput.duration)
          ? Number(providerInput.duration)
          : providerInput.duration;
      if (
        typeof seconds === 'number' &&
        Number.isFinite(seconds) &&
        seconds > 0
      )
        quantities.duration = seconds;
      quantities.framesPerSecond = 24;
    }
    if (nativeVideoRates.some((rate) => rate.unit === 'input-video-token')) {
      const videos = providerInput?.video_urls;
      if (
        videos === undefined ||
        (Array.isArray(videos) && videos.length === 0)
      ) {
        quantities.inputDuration = 0;
        delete quantities.referenceEvidenceHash;
      } else if (
        !Array.isArray(videos) ||
        !Number.isFinite(quantities.inputDuration) ||
        (quantities.inputDuration ?? 0) <= 0 ||
        !SHA256_HEX_PATTERN.test(quantities.referenceEvidenceHash ?? '')
      ) {
        delete quantities.inputDuration;
        delete quantities.referenceEvidenceHash;
      }
    }
  }
  return {
    ...quantities,
    modelKey,
    provider:
      provider === 'genfeedai' ? 'genfeed-ai' : (provider ?? profile.provider),
  };
}
