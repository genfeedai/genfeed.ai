import type { ReviewedProviderRate } from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import {
  canonicalFalUnit,
  mapFalPricing,
  type NormalizedFalPrice,
} from '@workers/crons/fal-model-watcher/fal-pricing';

/** Where a tiered snapshot's rates were read: fal's own pricing API. */
export const FAL_PRICING_API_URL = 'https://api.fal.ai/v1/models/pricing';

/**
 * Fal's structured prices for one endpoint, keyed on the input-schema
 * selectors they tier on. It is a pending contract like any other: an
 * operator approves it before a request is billed at these rates.
 */
export interface FalTieredPricingSnapshot {
  currency: 'USD';
  rates: ReviewedProviderRate[];
  rawPrices: NormalizedFalPrice[];
  source: 'fal-pricing-api';
  sourceUrl: typeof FAL_PRICING_API_URL;
  verifiedAt: string;
}

export type FalTieredPricingMapping =
  | {
      status: 'ok';
      /** Input-schema fields the tiers price on, sorted. */
      selectorKeys: string[];
      rates: ReviewedProviderRate[];
    }
  | { status: 'failed'; reason: string };

export type SelectorValue = string | number | boolean;
type TierRate = Pick<ReviewedProviderRate, 'isPerOutput' | 'unit'>;

/**
 * Fal units whose meaning is stated by the unit itself. Token units are left
 * out: fal states no token formula for an arbitrary model, so counting tokens
 * would be a guess (Seedance's reviewed tariff states its own).
 */
const FAL_UNIT_RATES: Record<string, TierRate> = {
  image: { unit: 'output' },
  megapixel: { isPerOutput: true, unit: 'megapixel' },
  request: { unit: 'request' },
  second: { isPerOutput: true, unit: 'second' },
  second_of_video: { isPerOutput: true, unit: 'second' },
  video_second: { isPerOutput: true, unit: 'second' },
};

type Failed = { status: 'failed'; reason: string };
const failed = (reason: string): Failed => ({ reason, status: 'failed' });

/**
 * A price's tier as flat key/value pairs: fal states it either as extra keys
 * beside the canonical fields or nested under `conditions`.
 */
function tierDimensions(
  price: NormalizedFalPrice,
): { status: 'ok'; dimensions: Record<string, unknown> } | Failed {
  const dimensions: Record<string, unknown> = {};
  const nested = price.conditionalDimensions.conditions;
  const entries = [
    ...Object.entries(price.conditionalDimensions).filter(
      ([key]) => !(key === 'conditions' && isRecord(nested)),
    ),
    ...(isRecord(nested) ? Object.entries(nested) : []),
  ];
  for (const [key, value] of entries) {
    if (Object.hasOwn(dimensions, key) && dimensions[key] !== value)
      return failed(`conflicting_pricing_dimension:${key}`);
    dimensions[key] = value;
  }
  return { dimensions, status: 'ok' };
}

/** The values a request may send for an input field, or null when unbounded. */
export function schemaValues(property: unknown): SelectorValue[] | null {
  if (!isRecord(property)) return null;
  if (Array.isArray(property.enum) && property.enum.length > 0) {
    const values = property.enum.filter(
      (value): value is SelectorValue =>
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean',
    );
    return values.length === property.enum.length ? values : null;
  }
  return property.type === 'boolean' ? [false, true] : null;
}

/** The schema's own spelling of a priced value, or null when it is not one. */
function schemaValue(
  options: SelectorValue[],
  value: SelectorValue,
): SelectorValue | null {
  const exact = options.find((option) => option === value);
  if (exact !== undefined) return exact;
  const text = String(value).toLowerCase();
  return (
    options.find(
      (option) =>
        (typeof value !== 'boolean' || typeof option === 'boolean') &&
        String(option).toLowerCase() === text,
    ) ?? null
  );
}

export function tierLabel(when: Record<string, SelectorValue>): string {
  return Object.keys(when)
    .sort()
    .map((key) => `${key}=${String(when[key])}`)
    .join(',');
}

export function* combinations(
  keys: string[],
  values: Map<string, SelectorValue[]>,
): Generator<Record<string, SelectorValue>> {
  const [key, ...rest] = keys;
  if (key === undefined) {
    yield {};
    return;
  }
  for (const value of values.get(key) ?? []) {
    for (const tail of combinations(rest, values))
      yield { [key]: value, ...tail };
  }
}

/**
 * Read fal's structured prices for one endpoint as reviewed rates keyed on its
 * input-schema selectors. Every price must name only fields the schema
 * enumerates, all prices must tier on the same fields in the same unit, and
 * together they must price every combination a request can send. Anything
 * else fails with a reason instead of guessing a tier.
 */
export function mapFalTieredPricing(
  prices: NormalizedFalPrice[],
  inputProperties: Record<string, unknown>,
  requiredSelectorKeys: readonly string[],
): FalTieredPricingMapping {
  if (prices.length === 0) return failed('missing_pricing');
  const rates: ReviewedProviderRate[] = [];
  const selectorValues = new Map<string, SelectorValue[]>();
  let selectorKeys: string[] | null = null;
  let billedUnit: string | null = null;

  for (const price of prices) {
    const base = mapFalPricing({ ...price, conditionalDimensions: {} });
    if (!base.supported) return failed(base.reason);
    const unit = canonicalFalUnit(price.unit);
    const rate = FAL_UNIT_RATES[unit];
    if (!rate) return failed(`unsupported_unit:${unit}`);

    const tier = tierDimensions(price);
    if (tier.status === 'failed') return tier;
    const when: Record<string, SelectorValue> = {};
    for (const key of Object.keys(tier.dimensions).sort()) {
      const value = tier.dimensions[key];
      if (!Object.hasOwn(inputProperties, key))
        return failed(`unmapped_pricing_dimension:${key}`);
      if (
        typeof value !== 'string' &&
        typeof value !== 'number' &&
        typeof value !== 'boolean'
      )
        return failed(`unsupported_pricing_dimension_value:${key}`);
      const options = schemaValues(inputProperties[key]);
      if (!options) return failed(`unenumerated_pricing_dimension:${key}`);
      const matched = schemaValue(options, value);
      if (matched === null)
        return failed(`value_not_in_schema:${key}=${String(value)}`);
      selectorValues.set(key, options);
      when[key] = matched;
    }

    const keys = Object.keys(when);
    if (selectorKeys && selectorKeys.join() !== keys.join())
      return failed('inconsistent_pricing_dimensions');
    selectorKeys = keys;
    if (billedUnit && billedUnit !== rate.unit)
      return failed('mixed_pricing_units');
    billedUnit = rate.unit;
    rates.push({
      component: 'output',
      unit: rate.unit,
      unitPriceUsd: Number(price.unitPrice),
      when,
      ...(rate.isPerOutput ? { isPerOutput: true } : {}),
    });
  }

  const keys = selectorKeys ?? [];
  const seen = new Set<string>();
  for (const rate of rates) {
    const label = tierLabel(rate.when);
    if (seen.has(label)) return failed(`ambiguous_tiers:${label}`);
    seen.add(label);
  }
  for (const when of combinations(keys, selectorValues)) {
    if (!seen.has(tierLabel(when)))
      return failed(`uncovered_tier:${tierLabel(when)}`);
  }
  const unpriced = requiredSelectorKeys.find((key) => !keys.includes(key));
  if (unpriced) return failed(`unpriced_pricing_selector:${unpriced}`);

  return { rates, selectorKeys: keys, status: 'ok' };
}
