import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';

/** Fliq's ids for the Seedance 2.0 series (letsfliq.com/models, read 2026-12-07). */
const FLIQ_SEEDANCE_ENDPOINTS = [
  'dreamina-seedance-2-0-260128',
  'dreamina-seedance-2-0-fast-260128',
  'dreamina-seedance-2-0-mini-260615',
] as const;

/** Inputs Fliq's text-to-video offer cannot carry; a request with one stays on Replicate. */
const UNSUPPORTED_FIELDS = [
  'image',
  'last_frame',
  'last_frame_image',
  'reference_audios',
  'reference_images',
  'reference_videos',
] as const;

function isEmpty(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  );
}

/**
 * Translate a Replicate `bytedance/seedance-2.0*` request for Fliq's Seedance
 * endpoints.
 *
 * Reviewed against letsfliq.com/docs (2026-12-07). Returns `undefined` when
 * the endpoint is not a Fliq Seedance offer (the generic mapper applies),
 * `null` when Fliq cannot serve the request, and the adapted request
 * otherwise. Only text-to-video is offered: Fliq's docs do not define the
 * image roles for a start or end frame, and reference media is billed per
 * second of input video, which the reviewed rates do not model. Fliq has no
 * request seed, so a seeded request stays on Replicate to stay reproducible.
 * Fliq calls the aspect ratio `ratio`.
 */
export function adaptFliqSeedanceRequest(
  endpoint: string | null | undefined,
  request: ModelCreditQuoteInput,
): ModelCreditQuoteInput | null | undefined {
  if (!FLIQ_SEEDANCE_ENDPOINTS.some((candidate) => candidate === endpoint))
    return undefined;
  if (!request.providerInput) return null;

  const native: Record<string, unknown> = { ...request.providerInput };
  for (const field of UNSUPPORTED_FIELDS) {
    if (!isEmpty(native[field])) return null;
    delete native[field];
  }
  if (!isEmpty(native.seed)) return null;
  delete native.seed;

  if (native.aspect_ratio !== undefined) {
    native.ratio = native.aspect_ratio;
    delete native.aspect_ratio;
  }

  return { ...request, providerInput: native };
}
