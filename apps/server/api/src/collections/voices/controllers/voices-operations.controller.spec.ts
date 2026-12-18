import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { VoicesOperationsController } from '@api/collections/voices/controllers/voices-operations.controller';
import { VoiceCloneService } from '@api/collections/voices/services/voice-clone.service';
import { VoiceGenerationService } from '@api/collections/voices/services/voice-generation.service';
import {
  CREDITS_DEFER_MODEL_RESOLUTION_KEY,
  CREDITS_KEY,
} from '@api/helpers/decorators/credits/credits.decorator';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { ActivitySource } from '@genfeedai/contracts';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeSingle: vi.fn(
    (_request: unknown, _serializer: unknown, data: unknown) => data,
  ),
}));

describe('VoicesOperationsController', () => {
  const request = {} as Request;
  const user = { id: 'user-1' } as User;
  const voice = { id: 'voice-1' };
  let cloneService: { clone: ReturnType<typeof vi.fn> };
  let generationService: {
    estimateSpeech: ReturnType<typeof vi.fn>;
    generate: ReturnType<typeof vi.fn>;
  };
  let controller: VoicesOperationsController;

  beforeEach(() => {
    cloneService = { clone: vi.fn().mockResolvedValue(voice) };
    generationService = {
      estimateSpeech: vi.fn(),
      generate: vi.fn().mockResolvedValue(voice),
    };
    controller = new VoicesOperationsController(
      cloneService as unknown as VoiceCloneService,
      generationService as unknown as VoiceGenerationService,
      testMediaTaskModel(),
    );
  });

  it('delegates generation and preserves the serialized response', async () => {
    const dto = { text: 'Hello', voiceId: 'voice-1' };

    await expect(controller.generate(request, user, dto)).resolves.toBe(voice);
    expect(generationService.generate).toHaveBeenCalledWith(user, dto);
  });

  it('quotes speech without generating or holding credits', async () => {
    const quote = {
      billingMode: 'platform',
      characters: 5,
      credits: 2,
      modelKey: 'elevenlabs/v3',
    };
    generationService.estimateSpeech.mockResolvedValue(quote);
    const dto = { text: 'Hello', voiceId: 'voice-1' };

    await expect(
      controller.quoteSpeech(request, user, dto),
    ).resolves.toMatchObject(quote);
    expect(generationService.estimateSpeech).toHaveBeenCalledWith(user, dto);
    expect(generationService.generate).not.toHaveBeenCalled();
    expect(
      new Reflector().get(
        CREDITS_KEY,
        VoicesOperationsController.prototype.quoteSpeech,
      ),
    ).toBeUndefined();
  });

  it('delegates cloning with the optional upload', async () => {
    const dto = { audioUrl: 'https://example.com/audio.mp3', name: 'Clone' };
    const file = { buffer: Buffer.from('audio') } as Express.Multer.File;

    await expect(controller.cloneVoice(request, user, dto, file)).resolves.toBe(
      voice,
    );
    expect(cloneService.clone).toHaveBeenCalledWith(user, dto, file, request);
  });

  it.each([
    ['generate', VoicesOperationsController.prototype.generate],
    ['clone', VoicesOperationsController.prototype.cloneVoice],
  ])('keeps deferred credit settlement on %s', (_name, handler) => {
    const reflector = new Reflector();

    expect(reflector.get(CREDITS_DEFER_MODEL_RESOLUTION_KEY, handler)).toBe(
      true,
    );
    expect(reflector.get(CREDITS_KEY, handler)).toMatchObject({
      source: ActivitySource.VOICE_GENERATION,
    });
  });

  it.each([
    ['generate', VoicesOperationsController.prototype.generate],
    ['quoteSpeech', VoicesOperationsController.prototype.quoteSpeech],
    ['cloneVoice', VoicesOperationsController.prototype.cloneVoice],
  ])(
    'preserves the public VoicesController operation id for %s',
    (name, handler) => {
      expect(
        Reflect.getMetadata('swagger/apiOperation', handler),
      ).toMatchObject({
        operationId: `VoicesController.${name}`,
        summary: name,
      });
    },
  );
});
