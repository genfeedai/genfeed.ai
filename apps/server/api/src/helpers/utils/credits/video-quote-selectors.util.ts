import { getDefaultVideoResolution } from '@genfeedai/helpers/media/video-resolution/video-resolution.helper';

/**
 * The resolution a video request runs at when it names none: the model's own
 * default, the one the dispatch carries. The estimate and the hold both quote
 * it, so a model that defaults to 1080p is never estimated at 720p. A model
 * with no resolution option keeps the Studio composer default.
 */
export function resolveVideoQuoteResolution(
  modelKey: string | undefined,
  requested?: string,
): string {
  return (
    requested ??
    (modelKey ? getDefaultVideoResolution(modelKey) : undefined) ??
    '720p'
  );
}

/**
 * The price selectors a video request supplies to the quote. Admission and the
 * Studio estimate both build them here so audio and resolution can never
 * diverge between what is shown and what is charged.
 */
export function buildVideoQuoteSelectors(input: {
  isAudioEnabled?: boolean;
  resolution?: string;
}): Record<string, string | boolean> {
  return {
    ...(input.resolution !== undefined ? { resolution: input.resolution } : {}),
    ...(input.isAudioEnabled !== undefined
      ? { audio: input.isAudioEnabled, generate_audio: input.isAudioEnabled }
      : {}),
  };
}
