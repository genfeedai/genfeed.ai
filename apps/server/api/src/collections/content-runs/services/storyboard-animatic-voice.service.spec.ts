import type { StoryboardARollSpeaker } from '@api/collections/content-runs/services/storyboard-a-roll-plan';
import { StoryboardAnimaticVoiceService } from '@api/collections/content-runs/services/storyboard-animatic-voice.service';
import type { VoiceCreditsService } from '@api/collections/voices/services/voice-credits.service';
import type { VoiceGenerationService } from '@api/collections/voices/services/voice-generation.service';
import type { VoicesService } from '@api/collections/voices/services/voices.service';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { VoiceProvider } from '@genfeedai/prisma';
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

const presenter = { voiceId: 'voice-1' } as StoryboardARollSpeaker;

function createService(row: Record<string, unknown> | null) {
  return new StoryboardAnimaticVoiceService(
    { findOne: vi.fn().mockResolvedValue(row) } as unknown as VoicesService,
    {} as VoiceCreditsService,
    {} as VoiceGenerationService,
  );
}

describe('StoryboardAnimaticVoiceService.resolve', () => {
  it.each([
    [VoiceProvider.ELEVENLABS, MODEL_KEYS.ELEVENLABS_FLASH_V2_5],
    [VoiceProvider.HEYGEN, MODEL_KEYS.HEYGEN_VOICE],
  ])('speaks a saved %s voice', async (voiceProvider, modelKey) => {
    const service = createService({
      externalVoiceId: 'external-1',
      id: 'voice-1',
      voiceProvider,
    });

    await expect(service.resolve('org-1', presenter)).resolves.toEqual({
      externalVoiceId: 'external-1',
      modelKey,
      provider: voiceProvider,
    });
  });

  it('refuses a voice whose provider has no draft speech model', async () => {
    const service = createService({
      externalVoiceId: 'external-1',
      id: 'voice-1',
      voiceProvider: VoiceProvider.GENFEED_AI,
    });

    await expect(service.resolve('org-1', presenter)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
