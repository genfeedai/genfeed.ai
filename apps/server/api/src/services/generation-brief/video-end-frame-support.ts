import { REMAINING_VIDEO_GENERATION_BRIEF_FAMILIES } from '@api/services/generation-brief/remaining-video-generation-brief-families';
import { MINIMAX_H3_MODEL_KEY } from '@genfeedai/contracts/api-types/contracts/video-generation-capability-profile.contract';

/**
 * Video models whose provider input has a native end-frame field. A
 * `last_frame` reference is only ever sent to one of these; any other model
 * rejects the request, so an end frame is never silently dropped or sent as a
 * plain reference image.
 */
const END_FRAME_MODEL_KEYS: readonly string[] = [
  MINIMAX_H3_MODEL_KEY,
  ...REMAINING_VIDEO_GENERATION_BRIEF_FAMILIES.flatMap((family) =>
    family.spec.lastFrameField
      ? family.profiles
          .filter((profile) =>
            profile.references.nativeFields.includes(
              family.spec.lastFrameField as string,
            ),
          )
          .map((profile) => profile.modelKey)
      : [],
  ),
].sort();

export function listEndFrameVideoModelKeys(): readonly string[] {
  return END_FRAME_MODEL_KEYS;
}

export function videoModelAcceptsEndFrame(modelKey: string): boolean {
  return END_FRAME_MODEL_KEYS.includes(modelKey);
}

/** The rejection text for an end frame sent to a model with no end-frame input. */
export function buildEndFrameUnsupportedMessage(
  modelLabel: string,
  modelKey: string,
): string {
  return `${modelLabel} (${modelKey}) has no end-frame input, so an end frame would not be honoured. Remove the end frame or pick a model that accepts one: ${END_FRAME_MODEL_KEYS.join(', ')}.`;
}
