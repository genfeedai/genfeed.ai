import { ModelProvider } from '@genfeedai/contracts';
import {
  MODEL_KEYS,
  MODEL_OUTPUT_CAPABILITIES,
} from '@genfeedai/contracts/constants';

export const NATIVE_SOUND_MESSAGE =
  'This model always generates sound. Choose a model with an audio switch to mute it.';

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
