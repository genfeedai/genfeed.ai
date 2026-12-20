import { isRecord } from '@genfeedai/utils/data/extract.util';
import {
  type SelectorValue,
  schemaValues,
} from '@workers/services/fal-tiered-pricing.util';

/** Estimate requests one endpoint may take before it is left unpriced. */
export const MAX_ESTIMATES_PER_ENDPOINT = 120;
const SAMPLE_PROMPT = 'A lighthouse on a cliff at dawn';
const SAMPLE_SECONDS = 5;
const DURATION_PATTERN = /^(\d+(?:\.\d+)?)s?$/;

/** An estimate our quotes could not reproduce. `reason` is a stable code. */
export class UnreadableEstimateError extends Error {
  constructor(
    readonly reason: string,
    readonly isUnsupported = false,
  ) {
    super(reason);
  }
}

/** Seconds a duration value asks for; null for `auto` and the like. */
export function durationSeconds(value: unknown): number | null {
  const match = DURATION_PATTERN.exec(String(value));
  const seconds = match ? Number(match[1]) : 0;
  return seconds > 0 ? seconds : null;
}

/**
 * The shortest and longest duration a request may ask for. Pricing both shows
 * a rate that changes with length, which one per-second rate cannot state.
 */
export function durationValues(property: unknown): SelectorValue[] {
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

/** A value the provider accepts for a required field that does not set the price. */
export function sampleValue(key: string, property: unknown): unknown {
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
