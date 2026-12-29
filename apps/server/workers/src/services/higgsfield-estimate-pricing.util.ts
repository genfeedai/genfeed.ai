import { deriveRequiredSelectorKeys } from '@api/collections/models/utils/model-billable-pricing-profile.util';
import type { ReviewedProviderRate } from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import {
  durationSeconds,
  durationValues,
  MAX_ESTIMATES_PER_ENDPOINT,
  sampleValue,
  UnreadableEstimateError,
} from '@workers/services/estimate-sampling.util';
import {
  combinations,
  type SelectorValue,
  schemaValues,
  tierLabel,
} from '@workers/services/fal-tiered-pricing.util';

const HIGGSFIELD_ESTIMATE_PRICING_SOURCE = 'higgsfield-estimate';

/**
 * Rates worked out from Higgsfield's own estimates. A pending contract like
 * any other: an operator approves it before a request is billed at them.
 */
export interface HiggsfieldEstimatePricing {
  currency: 'USD';
  rates: ReviewedProviderRate[];
  source: typeof HIGGSFIELD_ESTIMATE_PRICING_SOURCE;
  sourceUrl: string;
  verifiedAt: string;
}

/** The total in USD the provider states for one request body. */
export type HiggsfieldEstimator = (
  input: Record<string, unknown>,
) => Promise<number>;

interface EstimateSample {
  input: Record<string, unknown>;
  seconds: number | null;
  when: Record<string, SelectorValue>;
}

interface PricedSample extends EstimateSample {
  usd: number;
}

/** Each estimate is rounded up to the next tenth of a cent. */
const ESTIMATE_STEP_USD = 0.001;
const RATE_PRECISION = 1_000_000;
/** Keeps binary float noise from adding a step when a rate is rounded up. */
const FLOAT_SLACK = 1e-6;
const SAMPLE_IMAGE_URL = 'https://cdn.genfeed.ai/assets/cards/default.jpg';
/** Quotes multiply by the number of outputs, so a sample asks for one. */
const OUTPUT_COUNT_KEYS: ReadonlySet<string> = new Set([
  'batch_size',
  'num_images',
  'num_outputs',
]);
const SOURCE_MEDIA_PATTERN = /video|audio/;
const IMAGE_PATTERN = /image|frame/;
const MEDIA_URL_PATTERN = /_urls?$/;

/** `anyOf: [X, null]` is how a schema states an optional X. */
function inlineOptional(property: unknown): unknown {
  if (!isRecord(property) || !Array.isArray(property.anyOf)) return property;
  const { anyOf, ...rest } = property;
  const branches = anyOf.filter(
    (branch) => isRecord(branch) && branch.type !== 'null',
  );
  const [only] = branches;
  return branches.length === 1 && isRecord(only)
    ? { ...rest, ...only }
    : property;
}

/** Sample media for a field that takes a URL, or null when it takes none. */
function mediaSample(key: string, property: unknown): unknown {
  if (!isRecord(property)) return null;
  const item = property.type === 'array' ? property.items : property;
  const isUrl =
    (isRecord(item) && item.format === 'uri') || MEDIA_URL_PATTERN.test(key);
  if (!isUrl) return null;
  // What a source clip costs depends on its length, which is the customer's.
  if (SOURCE_MEDIA_PATTERN.test(key) || !IMAGE_PATTERN.test(key))
    throw new UnreadableEstimateError(`estimate_needs_source_media:${key}`);
  if (property.type !== 'array') return SAMPLE_IMAGE_URL;
  const count =
    typeof property.maxItems === 'number'
      ? property.maxItems
      : typeof property.minItems === 'number'
        ? property.minItems
        : 1;
  return Array.from({ length: Math.max(count, 1) }, () => SAMPLE_IMAGE_URL);
}

/**
 * Other values of a field our quotes do not price, to show whether choosing
 * them would cost more. Free text never sets the price.
 */
function probeValues(key: string, property: unknown): unknown[] {
  const media = mediaSample(key, property);
  if (media !== null) return [media];
  const options = schemaValues(property);
  if (options) return options;
  if (isRecord(property)) {
    if (property.const !== undefined || property.type === 'string') return [];
    if (property.type === 'integer' || property.type === 'number')
      return [property.minimum, property.maximum].filter(
        (value) => typeof value === 'number',
      );
  }
  throw new UnreadableEstimateError(`estimate_field_unreadable:${key}`);
}

function buildSamples(
  properties: Record<string, unknown>,
  required: ReadonlySet<string>,
  selectorKeys: readonly string[],
): EstimateSample[] {
  const base: Record<string, unknown> = {};
  for (const [key, property] of Object.entries(properties)) {
    if (key === 'duration' || selectorKeys.includes(key)) continue;
    if (OUTPUT_COUNT_KEYS.has(key)) base[key] = 1;
    else if (required.has(key))
      base[key] = mediaSample(key, property) ?? sampleValue(key, property);
    else if (
      isRecord(property) &&
      property.default !== undefined &&
      property.default !== null
    )
      base[key] = property.default;
  }

  const values = new Map<string, SelectorValue[]>();
  for (const key of selectorKeys) {
    const options = schemaValues(properties[key]);
    if (!options)
      throw new UnreadableEstimateError(`unenumerated_pricing_selector:${key}`);
    values.set(key, options);
  }
  const varied = [...selectorKeys];
  const durations = durationValues(properties.duration);
  if (durations.length > 0) {
    values.set('duration', durations);
    varied.push('duration');
  }
  const samples: EstimateSample[] = [];
  for (const combination of combinations(varied, values)) {
    const { duration, ...when } = combination;
    samples.push({
      input: { ...base, ...combination },
      seconds: duration === undefined ? null : durationSeconds(duration),
      when,
    });
    if (samples.length > MAX_ESTIMATES_PER_ENDPOINT)
      throw new UnreadableEstimateError('too_many_estimate_combinations');
  }
  return samples;
}

/**
 * One rate for a tier's shortest and longest request. Totals are rounded up,
 * so each bounds the per-second rate to a range; ranges that do not meet mean
 * the rate changes with length. The highest bound covers both totals.
 */
function readTierRate(tier: readonly PricedSample[]): {
  isPerOutput?: boolean;
  unit: 'output' | 'second';
  unitPriceUsd: number;
} {
  const timed = tier.flatMap(({ seconds, usd }) =>
    seconds === null
      ? []
      : [{ high: usd / seconds, low: (usd - ESTIMATE_STEP_USD) / seconds }],
  );
  if (timed.length === 0)
    return {
      unit: 'output',
      unitPriceUsd: Math.max(...tier.map(({ usd }) => usd)),
    };
  const highest = Math.max(...timed.map(({ high }) => high));
  const isFlat =
    Math.max(...timed.map(({ low }) => low)) <=
    Math.min(...timed.map(({ high }) => high)) + FLOAT_SLACK;
  if (!isFlat)
    throw new UnreadableEstimateError('estimate_rate_varies_with_duration');
  return {
    isPerOutput: true,
    unit: 'second',
    unitPriceUsd:
      Math.ceil(highest * RATE_PRECISION - FLOAT_SLACK) / RATE_PRECISION,
  };
}

/**
 * Work out an endpoint's rates from estimates of every combination of its
 * pricing selectors. Throws `UnreadableEstimateError` with a reason whenever a
 * request could cost more than the rates would state.
 */
export async function observeHiggsfieldEstimatePricing(
  endpoint: { inputSchema: Record<string, unknown>; sourceUrl: string },
  estimate: HiggsfieldEstimator,
  now: Date,
): Promise<HiggsfieldEstimatePricing> {
  const { inputSchema, sourceUrl } = endpoint;
  const properties = Object.fromEntries(
    Object.entries(
      isRecord(inputSchema.properties) ? inputSchema.properties : {},
    ).map(([key, property]) => [key, inlineOptional(property)]),
  );
  const required = new Set(
    Array.isArray(inputSchema.required) ? inputSchema.required.map(String) : [],
  );
  const selectorKeys = deriveRequiredSelectorKeys(properties);
  const samples = buildSamples(properties, required, selectorKeys);
  // Read every field before the first request, so an unreadable one costs none.
  const probes = Object.entries(properties)
    .filter(
      ([key]) =>
        key !== 'duration' &&
        !selectorKeys.includes(key) &&
        !OUTPUT_COUNT_KEYS.has(key),
    )
    .flatMap(([key, property]) =>
      probeValues(key, property).map((value) => ({ key, value })),
    );
  if (samples.length + probes.length > MAX_ESTIMATES_PER_ENDPOINT)
    throw new UnreadableEstimateError('too_many_estimate_combinations');

  const tiers = new Map<string, PricedSample[]>();
  let dearest: PricedSample | null = null;
  for (const sample of samples) {
    const priced = { ...sample, usd: await estimate(sample.input) };
    const label = tierLabel(sample.when);
    tiers.set(label, [...(tiers.get(label) ?? []), priced]);
    if (!dearest || priced.usd > dearest.usd) dearest = priced;
  }
  for (const { key, value } of probes) {
    if (!dearest || dearest.input[key] === value) continue;
    const usd = await estimate({ ...dearest.input, [key]: value });
    if (usd > dearest.usd)
      throw new UnreadableEstimateError(`estimate_rises_with:${key}`);
  }

  return {
    currency: 'USD',
    rates: [...tiers.values()].flatMap((tier) => {
      const [first] = tier;
      return first
        ? [{ component: 'output', ...readTierRate(tier), when: first.when }]
        : [];
    }),
    source: HIGGSFIELD_ESTIMATE_PRICING_SOURCE,
    sourceUrl,
    verifiedAt: now.toISOString(),
  };
}
