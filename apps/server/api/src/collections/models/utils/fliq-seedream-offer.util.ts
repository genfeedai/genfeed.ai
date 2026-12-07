import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';

/** Fliq's id for Seedream 5.5 (letsfliq.com/models/seedream-5.5, read 2026-12-07). */
const FLIQ_SEEDREAM_ENDPOINT = 'dola-seedream-5-5-261028';

/** The aspect ratios Fliq lists for Seedream 5.5. */
const RATIOS: readonly (readonly [number, number])[] = [
  [1, 1],
  [4, 3],
  [3, 4],
  [16, 9],
  [9, 16],
  [3, 2],
  [2, 3],
  [21, 9],
];
const RATIO_TOLERANCE = 0.02;

/**
 * fal's Seedream 5.5 bills $0.03 up to this many pixels and $0.0405 above, and
 * Fliq's 2K tier is $0.035. Below the band Fliq is dearer than fal, so only
 * larger requests are offered.
 */
const MIN_PIXELS = 2_610_000;
/** The 2K tier. A larger request needs a tier the flat rate does not cover. */
const MAX_PIXELS = 4_500_000;
const TIER_PIXELS = 4_194_304;
const SIZE_STEP = 16;

/** Reference media is billed per image by Fliq and is not modeled. */
const UNSUPPORTED_FIELDS = [
  'image',
  'image_url',
  'image_urls',
  'images',
  'input_images',
  'reference_images',
  'seed',
] as const;

/** Fields the request carries that the offer rebuilds from the dimensions. */
const DROPPED_FIELDS = ['image_size', 'prompt'] as const;

function isEmpty(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  );
}

function dimension(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

/** Width and height, from the quote or from a fal-style `image_size`. */
function requestedDimensions(
  request: ModelCreditQuoteInput,
  native: Record<string, unknown>,
): { height: number; width: number } | undefined {
  const size = native.image_size;
  const record =
    typeof size === 'object' && size !== null
      ? (size as Record<string, unknown>)
      : {};
  const width = dimension(request.width) ?? dimension(record.width);
  const height = dimension(request.height) ?? dimension(record.height);
  return width && height ? { height, width } : undefined;
}

/** `WxH` for the 2K tier at the listed ratio nearest the request. */
function tierSize(width: number, height: number): string | undefined {
  const ratio = width / height;
  const match = RATIOS.find(
    ([w, h]) => Math.abs(w / h - ratio) / ratio <= RATIO_TOLERANCE,
  );
  if (!match) return undefined;
  const [w, h] = match;
  const snapped = (value: number) => Math.round(value / SIZE_STEP) * SIZE_STEP;
  const fitWidth = snapped(Math.sqrt((TIER_PIXELS * w) / h));
  const fitHeight = snapped((fitWidth * h) / w);
  return `${fitWidth}x${fitHeight}`;
}

/**
 * Translate a fal `fal-ai/seedream-5.5` request for Fliq's Seedream 5.5.
 *
 * Reviewed against letsfliq.com/models/seedream-5.5 (2026-12-07). Returns
 * `undefined` when the endpoint is not the Fliq Seedream offer (the generic
 * mapper applies), `null` when Fliq should not serve the request, and the
 * adapted request otherwise. Fliq takes a size tier or a `WxH` near one, and
 * returns the standard size for the ratio, so the offer always asks for the 2K
 * tier at the requested ratio and is quoted at the 2K price. It declines
 * references (billed per image), a seed (none), an unlisted ratio and a size
 * outside the band where Fliq is cheaper than fal and the 2K tier applies.
 */
export function adaptFliqSeedreamRequest(
  endpoint: string | null | undefined,
  request: ModelCreditQuoteInput,
): ModelCreditQuoteInput | null | undefined {
  if (endpoint !== FLIQ_SEEDREAM_ENDPOINT) return undefined;

  const native: Record<string, unknown> = { ...request.providerInput };
  for (const field of UNSUPPORTED_FIELDS)
    if (!isEmpty(native[field])) return null;

  const requested = requestedDimensions(request, native);
  if (!requested) return null;
  const pixels = requested.width * requested.height;
  if (pixels <= MIN_PIXELS || pixels > MAX_PIXELS) return null;
  const size = tierSize(requested.width, requested.height);
  if (!size) return null;

  for (const field of DROPPED_FIELDS) delete native[field];
  for (const field of UNSUPPORTED_FIELDS) delete native[field];
  return { ...request, providerInput: { ...native, size } };
}
