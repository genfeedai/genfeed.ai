import { VoiceProvider } from '@genfeedai/contracts';
import type { Ingredient } from '@genfeedai/prisma';

export interface VoiceDocument extends Ingredient {
  externalVoiceId: string | null;
  provider?: VoiceProvider | null;
  sampleAudioUrl: string | null;
  /** Derived from `thumbnailKey` on read; not a Prisma column. */
  thumbnailUrl?: string | null;
}
