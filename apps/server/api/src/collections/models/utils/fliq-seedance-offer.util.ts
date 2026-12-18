import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';

const SEEDANCE_25 = 'dreamina-seedance-2-5-260628';
const FLIQ_SEEDANCE_ENDPOINTS = [
  SEEDANCE_25,
  'dreamina-seedance-2-0-260128',
  'dreamina-seedance-2-0-fast-260128',
  'dreamina-seedance-2-0-mini-260615',
] as const;

/** Accepted names per media input; the first is the one the offer sends on. */
const MEDIA_FIELDS = [
  ['image', 'image_url', 'start_image', 'start_image_url', 'first_frame_image'],
  ['last_frame', 'last_frame_image', 'end_image', 'end_image_url', 'end_frame'],
  ['reference_images', 'reference_image_urls'],
  ['reference_audios', 'reference_audio_urls'],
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
 * Translate a Replicate `bytedance/seedance-2.*` request for Fliq's Seedance
 * endpoints.
 *
 * Returns `undefined` when the endpoint is not a Fliq Seedance offer (the
 * generic mapper applies), `null` when Fliq cannot serve the request, and the
 * adapted request otherwise. It declines reference video, which Fliq bills at a
 * different rate, and a seed, which Fliq does not take, so a seeded request
 * stays reproducible elsewhere. Frames and reference media are separate modes,
 * and a first frame needs the `adaptive` ratio. Only 2.5 takes audio references
 * without an image.
 */
export function adaptFliqSeedanceRequest(
  endpoint: string | null | undefined,
  request: ModelCreditQuoteInput,
): ModelCreditQuoteInput | null | undefined {
  if (!FLIQ_SEEDANCE_ENDPOINTS.some((candidate) => candidate === endpoint))
    return undefined;
  if (!request.providerInput || request.inputDuration) return null;

  const native: Record<string, unknown> = { ...request.providerInput };
  for (const field of ['reference_videos', 'reference_video_urls']) {
    if (!isEmpty(native[field])) return null;
    delete native[field];
  }
  if (!isEmpty(native.seed) && native.seed !== -1) return null;
  delete native.seed;
  if (native.output_format === 'mp4') delete native.output_format;
  if (native.watermark === false) delete native.watermark;
  if (native.resolution === '4k') native.resolution = '4K';

  for (const fields of MEDIA_FIELDS) {
    const values = fields.map((key) => native[key]).filter((v) => !isEmpty(v));
    if (values.length > 1) return null;
    for (const field of fields) delete native[field];
    if (values.length) native[fields[0]] = values[0];
  }
  if (native.aspect_ratio !== undefined) {
    if (native.ratio && native.ratio !== native.aspect_ratio) return null;
    native.ratio = native.aspect_ratio;
    delete native.aspect_ratio;
  }
  if (native.last_frame && !native.image) return null;
  if (native.image) {
    if (native.reference_images || native.reference_audios) return null;
    if (native.ratio !== undefined && native.ratio !== 'adaptive') return null;
    native.ratio = 'adaptive';
  } else if (native.ratio === 'adaptive') return null;
  if (
    endpoint !== SEEDANCE_25 &&
    native.reference_audios &&
    !native.reference_images
  )
    return null;
  if (
    request.references &&
    !native.image &&
    !native.reference_images &&
    !native.reference_audios
  )
    return null;

  return { ...request, providerInput: native };
}
