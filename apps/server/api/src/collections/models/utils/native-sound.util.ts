import { ModelProvider } from '@genfeedai/contracts';
import {
  MODEL_KEYS,
  MODEL_OUTPUT_CAPABILITIES,
} from '@genfeedai/contracts/constants';

export const NATIVE_SOUND_MESSAGE =
  'This model always generates sound. Choose a model with an audio switch to mute it.';

/** What a caller should know before choosing a model that cannot be muted. */
const NATIVE_SOUND_NOTE =
  'Always returns a video with sound; it cannot be muted.';
const FRAME_SIZE_NOTE =
  'With a start frame the output size follows that image, so crop the image to the exact size you need.';

type SoundRegistration = {
  provider?: string | null;
  hasSpeech?: boolean | null;
  hasAudioToggle?: boolean | null;
};

/** The provider makes sound with every clip and has no field to turn it off. */
export function hasOnlyNativeSound(
  model: string,
  registered?: SoundRegistration | null,
): boolean {
  return (
    model === MODEL_KEYS.FAL_KLING_V4_5_PREVIEW ||
    (registered?.provider === ModelProvider.REPLICATE &&
      !(model in MODEL_OUTPUT_CAPABILITIES) &&
      registered.hasSpeech === true &&
      registered.hasAudioToggle === false)
  );
}

export function nativeSoundNote(
  model: string,
  registered?: SoundRegistration | null,
): string | undefined {
  if (!hasOnlyNativeSound(model, registered)) return undefined;
  return model === MODEL_KEYS.FAL_KLING_V4_5_PREVIEW
    ? `${NATIVE_SOUND_NOTE} ${FRAME_SIZE_NOTE}`
    : NATIVE_SOUND_NOTE;
}
