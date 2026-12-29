import type { VoiceProvider } from '@genfeedai/contracts';

/** A provider voice that can say an existing recording again. */
export interface ChangeableVoice {
  externalVoiceId: string;
  provider: VoiceProvider.ELEVENLABS | VoiceProvider.HEYGEN;
}
