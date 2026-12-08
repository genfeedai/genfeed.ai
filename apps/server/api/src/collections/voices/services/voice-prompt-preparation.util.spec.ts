import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { GenerateVoiceDto } from '@api/collections/voices/dto/generate-voice.dto';
import {
  buildVoiceDirection,
  prepareVoiceStructuredPrompt,
} from '@api/collections/voices/services/voice-prompt-preparation.util';
import { describe, expect, it, vi } from 'vitest';

const user = {
  brandId: 'brand-1',
  id: 'auth-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as unknown as User;

describe('voice-prompt-preparation.util', () => {
  it('defaults isVerbatim to true and preserves exact internal whitespace/line breaks', () => {
    const rawScript = 'Welcome to Genfeed.\n\nShip faster — without the noise.';
    const dto = Object.assign(new GenerateVoiceDto(), {
      delivery: 'warm, conversational',
      intent: 'Hero product demo voiceover',
      pacing: 'energetic 1.15x',
      text: rawScript,
      voiceId: 'voice-1',
    });

    const direction = buildVoiceDirection(dto);
    expect(direction.isVerbatim).toBe(true);
    expect(direction.lockedSlots).toEqual({
      delivery: 'warm, conversational',
      intent: 'Hero product demo voiceover',
      isVerbatim: true,
      pacing: 'energetic 1.15x',
      script: rawScript,
    });
  });

  it('keeps verbatim spoken text byte-for-byte unchanged even if enhancer tries to rewrite it, maps pacing to speed, and persists Prompt', async () => {
    const rawScript = 'Exact legal disclaimer.\n\nDo not change a word.';
    const dto = Object.assign(new GenerateVoiceDto(), {
      intent: 'Compliance read',
      pacing: 'measured 0.95x',
      text: rawScript,
      voiceId: 'voice-1',
    });
    const enhancementService = {
      enhance: vi.fn().mockResolvedValue({
        appliedPacks: [],
        brandId: 'brand-1',
        brandMode: 'approved_brand',
        enhancedPrompt: 'Hey folks, here is a casual rewrite!',
        originalPrompt: rawScript,
        slotProvenance: { delivery: 'enhanced', script: 'user' },
        source: 'default',
        status: 'applied',
        structuredPrompt: {
          assetType: 'voice',
          delivery: 'calm, authoritative',
          intent: 'Compliance read',
          isVerbatim: true,
          pacing: 'measured 0.95x',
          script: 'Hey folks, here is a casual rewrite!',
        },
      }),
    };
    const promptsService = {
      create: vi.fn().mockResolvedValue({ id: 'prompt-voice-1' }),
    };

    const prepared = await prepareVoiceStructuredPrompt({
      dto,
      enhancementService: enhancementService as never,
      model: 'elevenlabs/eleven-v4',
      promptsService: promptsService as never,
      user,
    });

    expect(prepared.spokenText).toBe(rawScript);
    expect(prepared.speed).toBe(0.95);
    expect(prepared.promptId).toBe('prompt-voice-1');
    expect(prepared.generationHarness?.enhancedPrompt).toBe(rawScript);
    expect(promptsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        assetType: 'voice',
        intent: 'Compliance read',
        original: rawScript,
        renderedPrompt: rawScript,
        speech: rawScript,
      }),
    );
  });

  it('allows script enhancement only when isVerbatim is explicitly false', async () => {
    const dto = Object.assign(new GenerateVoiceDto(), {
      isVerbatim: false,
      text: 'introduce our new AI video studio quickly',
      voiceId: 'voice-1',
    });
    const polished =
      'Meet your new AI video studio — built to ship in minutes.';
    const enhancementService = {
      enhance: vi.fn().mockResolvedValue({
        appliedPacks: [],
        brandId: 'brand-1',
        brandMode: 'approved_brand',
        enhancedPrompt: polished,
        originalPrompt: dto.text,
        slotProvenance: { delivery: 'enhanced', script: 'enhanced' },
        source: 'default',
        status: 'applied',
        structuredPrompt: {
          assetType: 'voice',
          delivery: 'upbeat, clear',
          isVerbatim: false,
          pacing: '1.1x',
          script: polished,
        },
      }),
    };

    const prepared = await prepareVoiceStructuredPrompt({
      dto,
      enhancementService: enhancementService as never,
      model: 'elevenlabs/eleven-v4',
      user,
    });

    expect(prepared.spokenText).toBe(polished);
    expect(prepared.speed).toBe(1.1);
  });
});
