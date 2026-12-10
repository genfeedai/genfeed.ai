import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';

/** Only text inputs covered by a published quote may reach the BeatAPI offer. */
export function adaptBeatApiVideoRequest(
  endpoint: string | null | undefined,
  request: ModelCreditQuoteInput,
): ModelCreditQuoteInput | null {
  if (
    !request.providerInput ||
    !endpoint ||
    request.inputDuration ||
    request.references
  )
    return null;
  const native = { ...request.providerInput };
  for (const field of [
    'image',
    'last_frame_image',
    'first_frame_image',
    'reference_audios',
    'reference_images',
    'reference_videos',
    'reference_audio_urls',
    'reference_image_urls',
    'reference_video_urls',
  ]) {
    const value = native[field];
    if (
      value != null &&
      value !== '' &&
      !(Array.isArray(value) && !value.length)
    )
      return null;
    delete native[field];
  }
  if (native.seed === -1 || native.seed == null) delete native.seed;

  // Replicate and BeatAPI both default to MP4 on Seedance 2.5.
  if (endpoint === 'seedance-2.5' && native.output_format === 'mp4')
    delete native.output_format;

  if (endpoint === 'seedance-2-mini') {
    // Replicate defaults audio on. BeatAPI Mini only produces silent video.
    if (native.generate_audio !== false) return null;
    delete native.generate_audio;
  }
  if (endpoint === 'minimax-h3' && native.ratio !== undefined) {
    native.aspect_ratio = native.ratio;
    delete native.ratio;
  }
  if (native.resolution === '768P') native.resolution = '768p';
  if (native.resolution === '4k') native.resolution = '4K';
  // Generic offer aliases (e.g. quality → resolution) are not part of this contract.
  const fields = [
    'prompt',
    'duration',
    'resolution',
    'aspect_ratio',
    'generate_audio',
  ];
  if (Object.keys(native).some((key) => !fields.includes(key))) return null;
  return { ...request, providerInput: native };
}
