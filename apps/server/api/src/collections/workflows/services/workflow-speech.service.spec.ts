import {
  ESTIMATED_SPEECH_CHARACTERS,
  WorkflowSpeechService,
} from '@api/collections/workflows/services/workflow-speech.service';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const request = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  text: 'Hello there',
  voiceId: 'voice-1',
};

describe('WorkflowSpeechService', () => {
  const resolvePlatformSpeechVoice = vi.fn();
  const resolveKey = vi.fn();
  const quoteSpeech = vi.fn();
  const getApiKey = vi.fn();
  const service = new WorkflowSpeechService(
    { resolvePlatformSpeechVoice } as never,
    { resolveKey } as never,
    { quoteSpeech } as never,
    { getApiKey } as never,
    { warn: vi.fn() } as never,
  );

  beforeEach(() => {
    vi.resetAllMocks();
    getApiKey.mockReturnValue('platform-key');
    resolveKey.mockResolvedValue(MODEL_KEYS.ELEVENLABS_V4);
    resolvePlatformSpeechVoice.mockResolvedValue({
      externalVoiceId: 'shared-voice',
    });
    quoteSpeech.mockImplementation(
      async ({ characters }: { characters: number }) => ({
        credits: characters * 2,
      }),
    );
  });

  it('prepares the platform key, voice and model at the price of the text', async () => {
    await expect(service.prepare(request)).resolves.toEqual({
      apiKey: 'platform-key',
      credits: 22,
      externalVoiceId: 'shared-voice',
      providerModelId: expect.any(String),
    });
  });

  it('refuses when Genfeed has no key', async () => {
    getApiKey.mockReturnValue(undefined);
    await expect(service.prepare(request)).rejects.toThrow(
      'Connect your ElevenLabs account',
    );
  });

  it('refuses a voice the platform account may not speak', async () => {
    resolvePlatformSpeechVoice.mockRejectedValue(
      new BadRequestException('private voice'),
    );
    await expect(service.prepare(request)).rejects.toThrow('private voice');
  });

  it('refuses a text longer than the model speaks', async () => {
    await expect(
      service.prepare({ ...request, text: 'a'.repeat(1_000_000) }),
    ).rejects.toThrow('speaks at most');
  });

  it('estimates a known text at the price the run charges', async () => {
    const { credits } = await service.prepare(request);
    await expect(service.estimate(request)).resolves.toEqual({
      credits,
      isEstimate: false,
    });
  });

  it('labels the price an estimate while the text is unknown', async () => {
    await expect(
      service.estimate({ ...request, text: undefined }),
    ).resolves.toEqual({
      credits: ESTIMATED_SPEECH_CHARACTERS * 2,
      isEstimate: true,
    });
  });

  it('gives no price when speech cannot be quoted', async () => {
    quoteSpeech.mockRejectedValue(new Error('no rate'));
    await expect(service.estimate(request)).resolves.toEqual({
      credits: null,
      isEstimate: false,
    });
  });
});
