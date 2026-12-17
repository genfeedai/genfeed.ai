import type {
  ResolvedAudioSource,
  ResolvedIdentity,
} from '@api/collections/videos/services/avatar-video-generation.types';
import type { HeyGenGenerationProvider } from '@genfeedai/contracts/interfaces';

/** What a HeyGen render was submitted with, frozen before it is sent. */
export function buildHeyGenReceipt(
  identity: ResolvedIdentity,
  organizationId: string,
  ingredientId: string,
  speech: Pick<ResolvedAudioSource, 'audioUrl' | 'heygenVoiceId'>,
): HeyGenGenerationProvider {
  const connection = identity.heygenConnection;
  if (!connection)
    throw new Error('HeyGen admission did not resolve a connection');
  return {
    version: 1,
    provider: 'heygen',
    organizationId,
    connection: connection.binding,
    avatar: identity.avatarRef ?? {
      source: 'photo',
      ingredientId: identity.photoIngredientId,
    },
    speech: {
      provider: speech.audioUrl
        ? identity.elevenlabsVoiceId
          ? 'elevenlabs'
          : 'audio'
        : 'heygen',
      externalVoiceId: speech.heygenVoiceId ?? identity.elevenlabsVoiceId,
      audioIngredientId: identity.audioIngredientId,
    },
    submissionId: ingredientId,
  };
}
