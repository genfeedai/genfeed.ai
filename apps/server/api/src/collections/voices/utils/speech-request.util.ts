import { createHash } from 'node:crypto';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import type { GenerateVoiceDto } from '@api/collections/voices/dto/generate-voice.dto';
import { ConflictException } from '@nestjs/common';

/** What an action id asked for, so it cannot be reused for something else. */
export const SPEECH_REQUEST_KEY = 'speechRequest';

export const speechRequestHash = (
  dto: Pick<GenerateVoiceDto, 'text' | 'voiceId'>,
) =>
  createHash('sha256')
    .update(JSON.stringify([dto.voiceId, dto.text]))
    .digest('hex');

export type SpeechRequest = {
  hash: string;
  /** The accepted speed, so a lost job is not made again at another one. */
  speed?: number;
};

export function readSpeechRequest(
  providerData: unknown,
): SpeechRequest | undefined {
  if (!providerData || typeof providerData !== 'object') return undefined;
  const request = (providerData as Record<string, unknown>)[SPEECH_REQUEST_KEY];
  if (!request || typeof request !== 'object') return undefined;
  const { hash, speed } = request as Record<string, unknown>;
  if (typeof hash !== 'string') return undefined;
  return typeof speed === 'number' ? { hash, speed } : { hash };
}

/** Voices saved before requests were recorded have nothing to compare. */
export function assertSameRequest(
  voice: Pick<IngredientDocument, 'providerData'>,
  dto: Pick<GenerateVoiceDto, 'text' | 'voiceId'>,
): void {
  const request = readSpeechRequest(voice.providerData);
  if (request && request.hash !== speechRequestHash(dto))
    throw new ConflictException(
      'This action already belongs to a different voice request.',
    );
}
