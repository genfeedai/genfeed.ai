import {
  isSeedanceFalVideoUrl,
  SEEDANCE_FRAMES_PER_SECOND,
  seedanceFalDimensions,
  seedanceFalExtraFrames,
} from '@api/helpers/utils/credits/seedance-fal-quote.util';
import type { ReviewedProviderRate } from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type {
  IFalEstimateComponent,
  IFalEstimateItem,
  IFalPriceEstimate,
} from '@workers/interfaces/model-discovery.interface';
import {
  combinations,
  type SelectorValue,
  schemaValues,
  tierLabel,
} from '@workers/services/fal-tiered-pricing.util';

export const FAL_ESTIMATE_PRICING_SOURCE = 'fal-pricing-estimate';

/**
 * Rates fal's estimate endpoint stated for every combination of an endpoint's
 * pricing selectors. It is a pending contract like any other: an operator
 * approves it before a request is billed at these rates.
 */
export interface FalEstimatePricingSnapshot {
  currency: 'USD';
  rates: ReviewedProviderRate[];
  source: typeof FAL_ESTIMATE_PRICING_SOURCE;
  sourceUrl: string;
  verifiedAt: string;
}

export type FalPriceEstimator = (
  items: IFalEstimateItem[],
) => Promise<IFalPriceEstimate[]>;

export type FalEstimatePricingObservation =
  | { status: 'ok'; pricing: FalEstimatePricingSnapshot }
  | {
      status: 'failed';
      /** Whether fal has no estimate for this endpoint at all. */
      isUnsupported: boolean;
      reason: string;
    };

interface EstimateEndpoint {
  endpoint: string;
  /** The contract's input fields, references inlined. */
  properties: Record<string, unknown>;
  required: string[];
  /** Fields a request must price, such as resolution or audio. */
  selectorKeys: string[];
}

interface EstimateRequest {
  input: Record<string, unknown>;
  seconds: number | null;
  when: Record<string, SelectorValue>;
}

type EstimatedRate = Pick<
  ReviewedProviderRate,
  'isPerOutput' | 'unit' | 'unitPriceUsd'
>;

class UnreadableEstimateError extends Error {
  constructor(
    readonly reason: string,
    readonly isUnsupported = false,
  ) {
    super(reason);
  }
}

const MAX_ESTIMATES_PER_ENDPOINT = 120;
const SAMPLE_PROMPT = 'A lighthouse on a cliff at dawn';
const SAMPLE_SECONDS = 5;
const DURATION_PATTERN = /^(\d+(?:\.\d+)?)s?$/;
const PLURAL_PATTERN = /s$/;
const ASPECT_RATIO_KEY = 'aspect_ratio';
/** How far our token count may exceed fal's where fal picks the shape. */
const MAX_TOKEN_OVERQUOTE = 1.02;

/** Seconds a duration value asks for; null for `auto` and the like. */
function durationSeconds(value: unknown): number | null {
  const match = DURATION_PATTERN.exec(String(value));
  const seconds = match ? Number(match[1]) : 0;
  return seconds > 0 ? seconds : null;
}

/**
 * The shortest and longest duration a request may ask for. Pricing both shows
 * a rate that changes with length, which one per-second rate cannot state.
 */
function durationValues(property: unknown): SelectorValue[] {
  if (!isRecord(property)) return [];
  const bounds =
    schemaValues(property) ??
    [property.minimum, property.maximum].filter(
      (value): value is number => typeof value === 'number',
    );
  const concrete = bounds
    .filter((value) => durationSeconds(value) !== null)
    .sort((a, b) => (durationSeconds(a) ?? 0) - (durationSeconds(b) ?? 0));
  const [shortest] = concrete;
  const longest = concrete.at(-1);
  if (shortest !== undefined && longest !== undefined)
    return shortest === longest ? [shortest] : [shortest, longest];
  const fallback = durationSeconds(property.default) ?? SAMPLE_SECONDS;
  return [property.type === 'string' ? String(fallback) : fallback];
}

/** A value fal accepts for a required field that does not set the price. */
function sampleValue(key: string, property: unknown): unknown {
  if (isRecord(property)) {
    if (property.default !== undefined && property.default !== null)
      return property.default;
    const example = Array.isArray(property.examples)
      ? property.examples[0]
      : property.example;
    if (example !== undefined && example !== null) return example;
    const [first] = schemaValues(property) ?? [];
    if (first !== undefined) return first;
  }
  if (key === 'prompt') return SAMPLE_PROMPT;
  throw new UnreadableEstimateError(`estimate_input_unavailable:${key}`);
}

function buildRequests(
  endpoint: EstimateEndpoint,
  isTokenPriced: boolean,
): EstimateRequest[] {
  const { properties, selectorKeys } = endpoint;
  const base: Record<string, unknown> = {};
  for (const key of endpoint.required) {
    if (key !== 'duration' && !selectorKeys.includes(key))
      base[key] = sampleValue(key, properties[key]);
  }
  if (Object.hasOwn(properties, 'num_images')) base.num_images = 1;

  const values = new Map<string, SelectorValue[]>();
  for (const key of selectorKeys) {
    const options = schemaValues(properties[key]);
    if (!options)
      throw new UnreadableEstimateError(`unenumerated_pricing_selector:${key}`);
    values.set(key, options);
  }
  const varied = [...selectorKeys];
  const vary = (key: string, options: SelectorValue[]) => {
    if (options.length === 0 || values.has(key)) return;
    values.set(key, options);
    varied.push(key);
  };
  vary('duration', durationValues(properties.duration));
  if (isTokenPriced) {
    // The shape sets the token count, so each one must match our own sizes.
    const aspect = properties[ASPECT_RATIO_KEY];
    const fallback = isRecord(aspect) ? aspect.default : undefined;
    vary(
      ASPECT_RATIO_KEY,
      schemaValues(aspect) ?? (typeof fallback === 'string' ? [fallback] : []),
    );
  }

  const total = varied.reduce(
    (count, key) => count * (values.get(key)?.length ?? 0),
    1,
  );
  if (total > MAX_ESTIMATES_PER_ENDPOINT)
    throw new UnreadableEstimateError('too_many_estimate_combinations');
  return [...combinations(varied, values)].map((combination) => ({
    input: { ...base, ...combination },
    seconds: durationSeconds(combination.duration),
    when: Object.fromEntries(
      selectorKeys.flatMap((key) => {
        const value = combination[key];
        return value === undefined ? [] : [[key, value]];
      }),
    ),
  }));
}

/** Field-name words, so fal's `audio` finds the schema's `generate_audio`. */
function fieldWords(name: string): string[] {
  return name
    .toLowerCase()
    .split('_')
    .map((word) => word.replace(PLURAL_PATTERN, ''));
}

/**
 * Every price dimension fal names must be one the request sets. A dimension
 * the request leaves to fal could charge another rate once a user sets it.
 */
function assertDimensionsExplained(
  component: IFalEstimateComponent,
  request: EstimateRequest,
  properties: Record<string, unknown>,
): void {
  for (const [dimension, value] of component.dimensions ?? []) {
    const words = fieldWords(dimension);
    const related = Object.keys(properties).filter((key) =>
      fieldWords(key).some((word) => words.includes(word)),
    );
    const selectors = related.filter((key) => Object.hasOwn(request.when, key));
    const isSame = (option: unknown) =>
      String(option).toLowerCase() === value.toLowerCase();
    const isExplained =
      selectors.length > 0
        ? selectors.some((key) => isSame(request.when[key]))
        : related.length > 0
          ? related.some((key) => {
              const options = schemaValues(properties[key]);
              return options?.length === 1 && isSame(options[0]);
            })
          : value === 'false';
    if (!isExplained)
      throw new UnreadableEstimateError(
        `estimate_dimension_unmapped:${dimension}`,
      );
  }
}

/** Our own token count for a request must cover fal's, and stay close to it. */
function assertTokenQuantity(
  quantity: number,
  request: EstimateRequest,
  sourceUrl: string,
): void {
  const dimensions = seedanceFalDimensions(
    sourceUrl,
    request.input.resolution,
    request.input[ASPECT_RATIO_KEY],
  );
  const quoted =
    dimensions && request.seconds !== null
      ? (dimensions[0] *
          dimensions[1] *
          (request.seconds * SEEDANCE_FRAMES_PER_SECOND +
            seedanceFalExtraFrames(sourceUrl))) /
        1024
      : 0;
  if (quoted < quantity || quoted > quantity * MAX_TOKEN_OVERQUOTE)
    throw new UnreadableEstimateError('estimate_token_quantity_mismatch');
}

function readRate(
  estimate: IFalPriceEstimate,
  request: EstimateRequest,
  properties: Record<string, unknown>,
  sourceUrl: string,
): EstimatedRate {
  if (estimate.error)
    throw new UnreadableEstimateError(
      `estimate_${estimate.error.type}`,
      estimate.error.type === 'not_supported',
    );
  const price = estimate.per_request;
  if (estimate.status !== 'complete' || !price)
    throw new UnreadableEstimateError('estimate_incomplete');
  if (price.minimum != null || price.clamped != null)
    throw new UnreadableEstimateError('estimate_has_minimum_charge');
  const [component, ...others] = price.components;
  if (!component || others.length > 0)
    throw new UnreadableEstimateError('estimate_has_several_charges');
  assertDimensionsExplained(component, request, properties);

  const quantity = Number(component.quantity);
  const unitPriceUsd = Number(component.rate);
  if (!(quantity > 0) || !(unitPriceUsd > 0))
    throw new UnreadableEstimateError('estimate_rate_unreadable');

  const metric = `${component.metric}/${component.billing_unit.name ?? ''}`;
  if (metric === 'video_tokens/token' && isSeedanceFalVideoUrl(sourceUrl)) {
    assertTokenQuantity(quantity, request, sourceUrl);
    return { isPerOutput: true, unit: 'video-token', unitPriceUsd };
  }
  if (metric === 'video_seconds/second') {
    if (quantity !== request.seconds)
      throw new UnreadableEstimateError('estimate_quantity_mismatch');
    return { isPerOutput: true, unit: 'second', unitPriceUsd };
  }
  if (metric === 'images/image') {
    if (quantity !== 1)
      throw new UnreadableEstimateError('estimate_quantity_mismatch');
    return { unit: 'output', unitPriceUsd };
  }
  throw new UnreadableEstimateError(
    `unsupported_estimate_metric:${component.metric}`,
  );
}

/**
 * Read an endpoint's rates from fal's own estimates, for every combination of
 * its pricing selectors. Anything our quotes could not reproduce fails with a
 * reason instead of guessing a rate.
 */
export async function observeFalEstimatePricing(
  endpoint: EstimateEndpoint,
  estimate: FalPriceEstimator,
  now: Date,
): Promise<FalEstimatePricingObservation> {
  const sourceUrl = `https://fal.ai/models/${endpoint.endpoint}`;
  try {
    const requests = buildRequests(endpoint, isSeedanceFalVideoUrl(sourceUrl));
    const rates = new Map<string, ReviewedProviderRate>();
    const observe = async (batch: EstimateRequest[]) => {
      if (batch.length === 0) return;
      const estimates = await estimate(
        batch.map(({ input }) => ({ endpoint_id: endpoint.endpoint, input })),
      );
      for (const [index, request] of batch.entries()) {
        const answer = estimates[index];
        if (!answer) throw new UnreadableEstimateError('estimate_incomplete');
        const rate = readRate(answer, request, endpoint.properties, sourceUrl);
        const label = tierLabel(request.when);
        const known = rates.get(label);
        if (
          known &&
          (known.unit !== rate.unit || known.unitPriceUsd !== rate.unitPriceUsd)
        )
          throw new UnreadableEstimateError(
            'estimate_rate_varies_within_selectors',
          );
        rates.set(label, {
          component: 'output',
          ...rate,
          when: request.when,
        });
      }
    };
    // Most endpoints have no estimate, which one request is enough to learn.
    await observe(requests.slice(0, 1));
    await observe(requests.slice(1));
    return {
      pricing: {
        currency: 'USD',
        rates: [...rates.values()],
        source: FAL_ESTIMATE_PRICING_SOURCE,
        sourceUrl,
        verifiedAt: now.toISOString(),
      },
      status: 'ok',
    };
  } catch (error: unknown) {
    const isKnown = error instanceof UnreadableEstimateError;
    return {
      isUnsupported: isKnown && error.isUnsupported,
      reason: isKnown ? error.reason : 'estimate_request_failed',
      status: 'failed',
    };
  }
}
