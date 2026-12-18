vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeSingle: vi.fn((_req, _serializer, data) => data),
}));

import { AvatarVideoController } from '@api/collections/videos/controllers/avatar-video.controller';
import type { AvatarSpeechService } from '@api/collections/videos/services/avatar-speech.service';
import { AvatarVideoGenerationService } from '@api/collections/videos/services/avatar-video-generation.service';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { testId } from '@helpers/testing/test-id.helper';
import { HttpException, HttpStatus } from '@nestjs/common';

const organizationId = testId('org');
const brandId = testId('brand');

describe('AvatarVideoController', () => {
  let controller: AvatarVideoController;

  const mockRequest = {} as never;
  const mockUser = {
    brandId,
    id: 'auth-provider-user',
    organizationId,
    userId: 'user-123',
  } as never;
  const mockAvatarVideoGenerationService = {
    generateAvatarVideo: vi.fn(),
  };
  const mockAvatarSpeechService = { getWords: vi.fn() };
  const mockVideosService = {
    findOne: vi.fn(),
  };

  beforeEach(() => {
    controller = new AvatarVideoController(
      mockAvatarVideoGenerationService as unknown as AvatarVideoGenerationService,
      mockVideosService as unknown as VideosService,
      mockAvatarSpeechService as unknown as AvatarSpeechService,
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('createAvatarVideo', () => {
    it('delegates avatar generation and returns the created ingredient', async () => {
      mockAvatarVideoGenerationService.generateAvatarVideo.mockResolvedValue({
        externalId: 'heygen-task-123',
        ingredientId: 'ingredient-123',
        status: 'processing',
      });
      mockVideosService.findOne.mockResolvedValue({ id: 'ingredient-123' });

      const result = await controller.createAvatarVideo(mockRequest, mockUser, {
        audioUrl: 'https://example.com/audio.mp3',
        fit: 'contain',
        photoUrl: 'https://example.com/photo.jpg',
        text: 'Hello world',
      });

      expect(
        mockAvatarVideoGenerationService.generateAvatarVideo,
      ).toHaveBeenCalledWith(
        expect.objectContaining({ fit: 'contain' }),
        expect.any(Object),
      );
      expect(mockVideosService.findOne).toHaveBeenCalledWith({
        id: 'ingredient-123',
        organizationId,
      });
      expect(result).toEqual({ id: 'ingredient-123' });
    });

    it('hands generation the request whose credits guard reserved the render', async () => {
      mockAvatarVideoGenerationService.generateAvatarVideo.mockResolvedValue({
        externalId: 'heygen-task-123',
        ingredientId: 'ingredient-123',
        status: 'processing',
      });
      mockVideosService.findOne.mockResolvedValue({ id: 'ingredient-123' });
      const request = {
        creditsConfig: {
          amount: 4,
          reservationId: 'pool-1',
          settlement: 'completion',
        },
      };

      await controller.createAvatarVideo(request as never, mockUser, {
        audioUrl: 'https://example.com/audio.mp3',
        photoUrl: 'https://example.com/photo.jpg',
        text: 'Hello world',
      });

      expect(
        mockAvatarVideoGenerationService.generateAvatarVideo,
      ).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ request }),
      );
    });

    it('leaves credit admission and settlement to the generation service', () => {
      const config = Reflect.getMetadata(
        'credits',
        AvatarVideoController.prototype.createAvatarVideo,
      );

      expect(config).toBeUndefined();
    });

    it('throws when the ingredient cannot be reloaded for serialization', async () => {
      mockAvatarVideoGenerationService.generateAvatarVideo.mockResolvedValue({
        externalId: 'heygen-task-123',
        ingredientId: 'ingredient-123',
        status: 'processing',
      });
      mockVideosService.findOne.mockResolvedValue(null);

      await expect(
        controller.createAvatarVideo(mockRequest, mockUser, {
          audioUrl: 'https://example.com/audio.mp3',
          photoUrl: 'https://example.com/photo.jpg',
          text: 'Hello world',
        }),
      ).rejects.toThrow(HttpException);

      try {
        await controller.createAvatarVideo(mockRequest, mockUser, {
          audioUrl: 'https://example.com/audio.mp3',
          photoUrl: 'https://example.com/photo.jpg',
          text: 'Hello world',
        });
      } catch (error) {
        expect((error as HttpException).getStatus()).toBe(
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }
    });
  });

  it("answers with the words of the caller's own video", async () => {
    const words = [{ endSeconds: 0.5, startSeconds: 0, text: 'Hello' }];
    mockAvatarSpeechService.getWords.mockResolvedValue(words);

    await expect(
      controller.readAvatarSpeech(mockRequest, mockUser, 'video-1'),
    ).resolves.toEqual({ id: 'video-1', words });
    expect(mockAvatarSpeechService.getWords).toHaveBeenCalledWith(
      organizationId,
      'video-1',
    );
  });
});
