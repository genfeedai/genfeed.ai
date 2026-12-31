import {
  assertSeedanceNativeOutputQuote,
  type SeedanceNativeOutputQuoteEvidence,
} from '@api/collections/videos/services/seedance-native-output-quote.util';
import {
  KleinPictureError,
  kleinReferenceHash,
} from '@api/helpers/utils/credits/klein-reference.util';
import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import { createPricingUnavailableException } from '@api/helpers/utils/credits/pricing-unavailable.util';
import {
  isSeedanceFalVideoUrl,
  SEEDANCE_FRAMES_PER_SECOND,
  seedanceFalDimensions,
  seedanceFalExtraFrames,
} from '@api/helpers/utils/credits/seedance-fal-quote.util';
import {
  isSeedream55FalUrl,
  seedream55FalResolution,
} from '@api/helpers/utils/credits/seedream-fal-quote.util';
import {
  isFlux2KleinOutputMegapixels,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import type {
  ModelBillablePricingProfile,
  ModelBillableQuoteRequest,
} from '@genfeedai/contracts/interfaces';
import {
  REPLICATE_UNSET_SELECTOR_VALUE,
  resolveVariantSelectors,
  variantRuleFields,
} from '@genfeedai/pricing';
import { BadRequestException } from '@nestjs/common';

const DECIMAL_NUMBER_PATTERN = /^\d+(?:\.\d+)?$/;
const DIGITS_ONLY_PATTERN = /^\d+$/;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;

// Providers that bill input megapixels (FLUX.2 dev, flex) are not told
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
      // Replicate prices some models separately when the field is left out.
      else if (
        value === undefined &&
        selectors[key] === undefined &&
        profile.reviewedPricing?.rates.some(
          (rate) => rate.when[key] === REPLICATE_UNSET_SELECTOR_VALUE,
        )
      )
        selectors[key] = REPLICATE_UNSET_SELECTOR_VALUE;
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
  // The size sent sets the price, whatever resolution the caller named.
  if (
    selectorKeys.has('resolution') &&
    isSeedream55FalUrl(profile.reviewedPricing?.sourceUrl)
  )
    quantities.selectors = {
      ...quantities.selectors,
      resolution: seedream55FalResolution({ ...quantities, providerInput }),
    };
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
    modelKey === MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B &&
    profile.provider === 'replicate'
  ) {
    const rates = profile.reviewedPricing?.rates;
    if (
      !rates?.some(
        (rate) => rate.unit === 'input-megapixel' && rate.isPerOutput,
      ) ||
      !rates.some(
        (rate) =>
          rate.unit === 'megapixel' &&
          rate.isPerOutput &&
          rate.when.output_megapixels !== undefined,
      )
    )
      throw createPricingUnavailableException(
        modelKey,
        'The reviewed Klein pixel rates are unavailable.',
      );
    const images = providerInput?.images;
    if (!isFlux2KleinOutputMegapixels(providerInput?.output_megapixels))
      throw new BadRequestException(
        'Select a supported output size for FLUX.2 Klein.',
      );
    if (!Array.isArray(images)) throw new KleinPictureError(1);
    quantities.selectors = {
      output_megapixels: providerInput.output_megapixels,
    };
    // Output is selected by MP, never by approximate canvas dimensions.
    delete quantities.width;
    delete quantities.height;
    if (images.length === 0) {
      quantities.inputMegapixels = 0;
      delete quantities.referenceEvidenceHash;
    } else if (
      !quantities.inputMegapixels ||
      quantities.referenceEvidenceHash !==
        kleinReferenceHash(images, quantities.inputMegapixels)
    )
      throw new KleinPictureError(1);
  } else if (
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
    delete quantities.extraFrames;
    const source = profile.reviewedPricing?.sourceUrl ?? '';
    if (isSeedanceFalVideoUrl(source) && providerInput) {
      const dimensions = seedanceFalDimensions(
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
      quantities.framesPerSecond = SEEDANCE_FRAMES_PER_SECOND;
      // A rate that names the frame rate is selected by it, at the quote and
      // again when the dispatch checks the price it was funded at.
      if (selectorKeys.has('framesPerSecond'))
        quantities.selectors = {
          ...quantities.selectors,
          framesPerSecond: SEEDANCE_FRAMES_PER_SECOND,
        };
      const extraFrames = seedanceFalExtraFrames(source);
      if (extraFrames > 0) quantities.extraFrames = extraFrames;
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
