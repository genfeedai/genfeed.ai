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
 * Fliq's size tiers and the largest request each one serves. Fliq charges $0.02
 * at 1K and 1.5K and $0.035 at 2K; fal charges $0.03 up to 2.60 megapixels and
 * $0.0525 up to 4.62, so Fliq is cheaper in every tier.
 */
const TIERS = [
  { resolution: '1K', side: 1024, maxPixels: 1_200_000 },
  { resolution: '1.5K', side: 1536, maxPixels: 2_610_000 },
  { resolution: '2K', side: 2048, maxPixels: 4_500_000 },
];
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

/** `WxH` for a tier at the listed ratio nearest the request. */
function tierSize(
  width: number,
  height: number,
  side: number,
): string | undefined {
  const ratio = width / height;
  const match = RATIOS.find(
    ([w, h]) => Math.abs(w / h - ratio) / ratio <= RATIO_TOLERANCE,
  );
  if (!match) return undefined;
  const [w, h] = match;
  const snapped = (value: number) => Math.round(value / SIZE_STEP) * SIZE_STEP;
  const fitWidth = snapped(side * Math.sqrt(w / h));
  const fitHeight = snapped((fitWidth * h) / w);
  return `${fitWidth}x${fitHeight}`;
}

/**
 * Translate a fal `fal-ai/seedream-5.5` request for Fliq's Seedream 5.5.
 *
 * Returns `undefined` when the endpoint is not the Fliq Seedream offer (the
 * generic mapper applies), `null` when Fliq should not serve the request, and
 * the adapted request otherwise. One tier sets both the quoted `resolution` and
 * the `size` sent, so the price always matches the image. It declines
 * references (billed per image), a seed (none), an unlisted ratio and a size
 * outside the tiers.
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
  const tier = TIERS.find(({ maxPixels }) => pixels <= maxPixels);
  if (!tier || pixels < 900_000 || request.references) return null;
  if (native.resolution && native.resolution !== tier.resolution) return null;
  const size = tierSize(requested.width, requested.height, tier.side);
  if (!size) return null;

  for (const field of DROPPED_FIELDS) delete native[field];
  for (const field of UNSUPPORTED_FIELDS) delete native[field];
  return {
    ...request,
    providerInput: { ...native, resolution: tier.resolution, size },
  };
}
