import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import { GPT_IMAGE_26_OFFERS } from '@genfeedai/contracts/constants';

const GPT_IMAGE_26_ENDPOINTS: readonly string[] = GPT_IMAGE_26_OFFERS.map(
  (offer) => offer.endpoint,
);

/** The named ratios Replicate lists for GPT Image 2.6. */
const RATIOS = [
  ['1:1', 1],
  ['3:2', 3 / 2],
  ['2:3', 2 / 3],
  ['4:3', 4 / 3],
  ['3:4', 3 / 4],
  ['16:9', 16 / 9],
  ['9:16', 9 / 16],
] as const;
const RATIO_TOLERANCE = 0.02;

/** The qualities both providers sell. fal draws "high" when none is given. */
const QUALITIES = ['low', 'medium', 'high'];

/** What a fal text request may carry; anything else is a feature to keep. */
const KNOWN_FIELDS = ['aspect_ratio', 'image_size', 'prompt', 'quality'];

function namedRatio(
  request: ModelCreditQuoteInput,
  native: Record<string, unknown>,
): string | undefined {
  if (native.aspect_ratio !== undefined)
    return RATIOS.find(([name]) => name === native.aspect_ratio)?.[0];
  if (!request.width || !request.height) return undefined;
  const ratio = request.width / request.height;
  return RATIOS.find(
    ([, value]) => Math.abs(value - ratio) / ratio <= RATIO_TOLERANCE,
  )?.[0];
}

/**
 * Translate a fal GPT Image 2.6 text request for the same model on Replicate.
 *
 * Returns `undefined` for any other endpoint, and `null` when Replicate cannot
 * draw the same picture: source images, an unlisted ratio or an unknown field.
 * Quality "auto" is sent as "high", which is what the customer's price is
 * based on; Replicate charges twice as much for its own "auto".
 */
export function adaptReplicateGptImageRequest(
  endpoint: string | null | undefined,
  request: ModelCreditQuoteInput,
): ModelCreditQuoteInput | null | undefined {
  if (!endpoint || !GPT_IMAGE_26_ENDPOINTS.includes(endpoint)) return undefined;
  const native = request.providerInput ?? {};
  if (
    request.references ||
    Object.entries(native).some(
      ([field, value]) => value !== undefined && !KNOWN_FIELDS.includes(field),
    )
  )
    return null;
  const aspect_ratio = namedRatio(request, native);
  const requested = native.quality ?? request.selectors?.quality ?? 'high';
  const quality = requested === 'auto' ? 'high' : requested;
  if (
    !aspect_ratio ||
    typeof quality !== 'string' ||
    !QUALITIES.includes(quality)
  )
    return null;
  return {
    ...request,
    selectors: {},
    providerInput: {
      ...(native.prompt === undefined ? {} : { prompt: native.prompt }),
      aspect_ratio,
      quality,
    },
  };
}
