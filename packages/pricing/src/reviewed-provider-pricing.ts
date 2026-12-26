import type {
  ProviderCostQuote,
  ProviderQuoteDimensions,
  ReviewedProviderPricing,
  ReviewedProviderRate,
} from '@genfeedai/contracts/interfaces';

import {
  ceilDecimalPricingRatio,
  multiplyDecimalPricing,
  sumDecimalPricing,
} from './decimal-pricing';
import { applyMargin } from './plans-pricing';

const SELECTOR_NUMBER_PATTERN = /^\s*-?\d+(\.\d+)?\s*$/;
const HTTPS_PREFIX_PATTERN = /^https:\/\//;

/** The number a selector value spells (`6` or `'6'`), else null. */
export function selectorNumber(
  value: string | number | boolean | undefined,
): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && SELECTOR_NUMBER_PATTERN.test(value))
    return Number(value);
  return null;
}

/**
 * Selector values compare exactly (case-sensitive), except that a finite
 * numeric string equals the number it spells: `'6'` matches `6`.
 */
export function selectorValuesEqual(
  selected: string | number | boolean | undefined,
  declared: string | number | boolean,
): boolean {
  if (selected === declared) return true;
  const numeric = (value: unknown): number | null =>
    typeof value === 'number'
      ? value
      : typeof value === 'string' && SELECTOR_NUMBER_PATTERN.test(value)
        ? Number(value)
        : null;
  if (typeof selected === 'boolean' || typeof declared === 'boolean')
    return false;
  if (typeof selected === typeof declared) return false;
  const left = numeric(selected);
  return left !== null && Number.isFinite(left) && left === numeric(declared);
}

function validQuantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function unitsForRate(
  rate: ReviewedProviderRate,
  input: ProviderQuoteDimensions,
): number | null {
  switch (rate.unit) {
    case 'request':
      return input.requests ?? 1;
    case 'output':
      return input.outputs ?? 1;
    case 'second':
      if (rate.durationFormula) {
        if (
          !validQuantity(input.duration) ||
          input.duration <= 0 ||
          !validQuantity(input.inputDuration) ||
          input.inputDuration <= 0
        )
          return null;
        return sumDecimalPricing([
          input.duration,
          Math.max(input.duration, input.inputDuration),
        ]);
      }
      return input.duration ?? null;
    case 'input-second':
      return input.inputDuration ?? null;
    case 'megapixel':
      return validQuantity(input.width) &&
        input.width > 0 &&
        validQuantity(input.height) &&
        input.height > 0
        ? multiplyDecimalPricing(input.width, input.height, 0.000001)
        : null;
    case 'input-megapixel':
      return input.inputMegapixels ?? null;
    case 'frame':
      return input.frames ?? null;
    case 'input-token':
      return input.inputTokens ?? null;
    case 'output-token':
      return input.outputTokens ?? null;
    case 'video-token':
    case 'input-video-token': {
      const duration =
        rate.unit === 'video-token' ? input.duration : input.inputDuration;
      // Only the generated video carries extra frames, not its references.
      const extraFrames =
        rate.unit === 'video-token' ? (input.extraFrames ?? 0) : 0;
      return Number.isSafeInteger(input.width) &&
        Number.isSafeInteger(input.height) &&
        validQuantity(input.width) &&
        input.width > 0 &&
        validQuantity(input.height) &&
        input.height > 0 &&
        validQuantity(input.framesPerSecond) &&
        input.framesPerSecond > 0 &&
        validQuantity(duration) &&
        validQuantity(extraFrames) &&
        (rate.unit === 'input-video-token' || duration > 0)
        ? multiplyDecimalPricing(
            input.width,
            input.height,
            sumDecimalPricing([
              multiplyDecimalPricing(duration, input.framesPerSecond),
              extraFrames,
            ]),
            0.0009765625,
          )
        : null;
    }
    case 'character':
      return input.characters ?? null;
    case 'reference':
      return input.references ?? null;
    default:
      return null;
  }
}

/** Only explicit reviewed rate bands can price a request; no default tiers. */
export function quoteReviewedProviderPricing(
  pricing: ReviewedProviderPricing,
  input: ProviderQuoteDimensions,
  marginMultiplier: number,
): ProviderCostQuote {
  const unresolved = (reason: string): ProviderCostQuote => ({
    status: 'unresolved',
    reason,
  });
  if (
    pricing.currency !== 'USD' ||
    pricing.reviewStatus !== 'approved' ||
    !HTTPS_PREFIX_PATTERN.test(pricing.sourceUrl) ||
    !Number.isFinite(Date.parse(pricing.verifiedAt))
  ) {
    return unresolved(
      'Provider currency, dated source, or approval is unavailable',
    );
  }
  if (!Number.isFinite(marginMultiplier) || marginMultiplier <= 0) {
    return unresolved('Configured conversion policy is unavailable');
  }
  const outputs = input.outputs ?? 1;
  if (
    !Number.isSafeInteger(outputs) ||
    outputs < 1 ||
    pricing.rates.length === 0
  ) {
    return unresolved('Output count or provider rates are unavailable');
  }
  const components = new Map<string, ReviewedProviderRate[]>();
  for (const rate of pricing.rates) {
    if (
      !rate.component ||
      !validQuantity(rate.unitPriceUsd) ||
      (rate.unitPriceUsd === 0 && !pricing.isFree)
    ) {
      return unresolved('Missing or invalid provider rate');
    }
    components.set(rate.component, [
      ...(components.get(rate.component) ?? []),
      rate,
    ]);
  }
  const componentCosts: number[] = [];
  for (const [component, rates] of components) {
    const matches = rates.filter((rate) =>
      Object.entries(rate.when).every(([key, value]) =>
        selectorValuesEqual(input.selectors?.[key], value),
      ),
    );
    if (matches.length !== 1)
      return unresolved(`Unpriced or ambiguous variant: ${component}`);
    const rate = matches[0];
    if (!rate) return unresolved(`Missing rate: ${component}`);
    // A reviewed MP target takes precedence over the approximate canvas
    // dimensions. Only an exact match to the dispatched tier reaches here.
    const units =
      rate.unit === 'megapixel' && rate.when.output_megapixels !== undefined
        ? selectorNumber(rate.when.output_megapixels)
        : unitsForRate(rate, input);
    const included = rate.includedUnits ?? 0;
    const minimum = rate.minimumUnits ?? 0;
    const step = rate.roundUnitsTo ?? 0;
    if (
      !validQuantity(units) ||
      !validQuantity(included) ||
      !validQuantity(minimum) ||
      !validQuantity(step) ||
      (['second', 'megapixel', 'output', 'frame', 'request'].includes(
        rate.unit,
      ) &&
        units <= 0) ||
      ([
        'output',
        'request',
        'frame',
        'input-token',
        'output-token',
        'character',
        'reference',
      ].includes(rate.unit) &&
        !Number.isSafeInteger(units)) ||
      (['output', 'request'].includes(rate.unit) && rate.isPerOutput)
    ) {
      return unresolved(`Missing or invalid billed quantity: ${component}`);
    }
    let billedUnits = Math.max(
      minimum,
      sumDecimalPricing([units, -included]),
      0,
    );
    if (step > 0)
      billedUnits = multiplyDecimalPricing(
        ceilDecimalPricingRatio([billedUnits], step),
        step,
      );
    componentCosts.push(
      multiplyDecimalPricing(
        billedUnits,
        rate.unitPriceUsd,
        rate.isPerOutput ? outputs : 1,
      ),
    );
  }
  const providerCostUsd = sumDecimalPricing(componentCosts);
  if (!Number.isFinite(providerCostUsd))
    return unresolved('Provider cost is outside supported precision');
  if (providerCostUsd === 0 && !pricing.isFree)
    return unresolved(
      'Zero provider cost requires an explicit free designation',
    );
  return {
    status: 'priced',
    providerCostUsd,
    credits:
      providerCostUsd === 0
        ? 0
        : applyMargin(providerCostUsd, marginMultiplier),
  };
}
