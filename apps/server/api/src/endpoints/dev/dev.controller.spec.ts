import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { DevController } from '@api/endpoints/dev/dev.controller';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { IngredientCategory } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { HttpException } from '@nestjs/common';

describe('DevController', () => {
  const user = { organizationId: 'org-1' } as User;
  let controller: DevController;
  let configService: { ingredientsEndpoint: string; isProduction: boolean };
  let loggerService: {
    error: ReturnType<typeof vi.fn>;
    log: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };
  let notificationsService: { dispatch: ReturnType<typeof vi.fn> };
  let ingredientsService: { findOne: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    configService = {
      ingredientsEndpoint: 'https://cdn.example.com',
      isProduction: false,
    };
    loggerService = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };
    notificationsService = {
      dispatch: vi.fn().mockResolvedValue(undefined),
    };
    ingredientsService = { findOne: vi.fn() };

    controller = new DevController(
      configService as unknown as ConfigService,
      loggerService as unknown as LoggerService,
      notificationsService as unknown as ActivityRecorderService,
      ingredientsService as unknown as IngredientsService,
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('throws FORBIDDEN when in production mode', async () => {
    configService.isProduction = true;
    controller = new DevController(
      configService as unknown as ConfigService,
      loggerService as unknown as LoggerService,
      notificationsService as unknown as ActivityRecorderService,
      ingredientsService as unknown as IngredientsService,
    );

    await expect(
      controller.debugDiscordCard({ ingredientId: 'abc' }, user),
    ).rejects.toThrow(HttpException);
  });

  it('throws BAD_REQUEST when ingredientId is missing', async () => {
    await expect(
      controller.debugDiscordCard({ ingredientId: '' }, user),
    ).rejects.toThrow(HttpException);
  });

  it('throws NOT_FOUND when ingredient does not exist', async () => {
    ingredientsService.findOne.mockResolvedValue(null);
    const ingredientId = testId('ingredient').toString();
    await expect(
      controller.debugDiscordCard({ ingredientId }, user),
    ).rejects.toThrow(HttpException);
  });

  it('looks the ingredient up inside the caller organization and sends no card for another one', async () => {
    ingredientsService.findOne.mockResolvedValue(null);
    const ingredientId = testId('ingredient').toString();

    await expect(
      controller.debugDiscordCard({ ingredientId }, user),
    ).rejects.toThrow(HttpException);

    expect(ingredientsService.findOne).toHaveBeenCalledWith(
      { id: ingredientId, organizationId: 'org-1' },
      expect.anything(),
    );
    expect(notificationsService.dispatch).not.toHaveBeenCalled();
  });

  it('sends Discord notification for valid ingredient', async () => {
    const ingredientId = testId('ingredient').toString();
    ingredientsService.findOne.mockResolvedValue({
      category: 'image',
      id: ingredientId,
      metadata: { width: 1024 },
      prompt: 'a sunset',
    });

    const result = await controller.debugDiscordCard({ ingredientId }, user);

    expect(result.success).toBe(true);
    expect(result.data.category).toBe('image');
    expect(notificationsService.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [
          expect.objectContaining({
            destination: null,
            message: expect.objectContaining({
              action: 'ingredient_notification',
              type: 'discord',
            }),
          }),
        ],
      }),
    );
  });

  it('builds correct CDN URL', async () => {
    const ingredientId = testId('ingredient').toString();
    ingredientsService.findOne.mockResolvedValue({
      category: 'video',
      id: ingredientId,
      metadata: {},
      prompt: 'a test',
    });

    const result = await controller.debugDiscordCard({ ingredientId }, user);
    expect(result.data.cdnUrl).toBe(
      `https://cdn.example.com/videos/${ingredientId}`,
    );
  });

  // Regression: `ingredient.category` is a SCREAMING_SNAKE IngredientCategory
  // in production, but the S3/CDN folder convention is lowercase plural. The
  // raw `${category}s` interpolation produced `VIDEOs/`, addressing a key that
  // never exists. The lowercase fixtures above are why this shipped green.
  it('lower-cases a SCREAMING_SNAKE category when building the CDN URL', async () => {
    const ingredientId = testId('ingredient').toString();
    ingredientsService.findOne.mockResolvedValue({
      category: IngredientCategory.VIDEO,
      id: ingredientId,
      metadata: {},
      prompt: 'a test',
    });

    const result = await controller.debugDiscordCard({ ingredientId }, user);

    expect(result.data.cdnUrl).toBe(
      `https://cdn.example.com/videos/${ingredientId}`,
    );
    expect(result.data.cdnUrl).not.toContain('VIDEO');
  });

  it('logs start and completion', async () => {
    const ingredientId = testId('ingredient').toString();
    ingredientsService.findOne.mockResolvedValue({
      category: 'image',
      id: ingredientId,
      metadata: {},
      prompt: 'test',
    });

    await controller.debugDiscordCard({ ingredientId }, user);
    expect(loggerService.log).toHaveBeenCalledTimes(2);
  });

  it('logs error and wraps when sendNotification fails', async () => {
    const ingredientId = testId('ingredient').toString();
    ingredientsService.findOne.mockResolvedValue({
      _id: ingredientId,
      category: 'image',
      metadata: {},
      prompt: 'test',
    });
    notificationsService.dispatch.mockRejectedValue(new Error('Redis down'));

    await expect(
      controller.debugDiscordCard({ ingredientId }, user),
    ).rejects.toThrow(HttpException);
    expect(loggerService.error).toHaveBeenCalled();
  });

  it('warns on construction when in production', () => {
    configService.isProduction = true;
    new DevController(
      configService as unknown as ConfigService,
      loggerService as unknown as LoggerService,
      notificationsService as unknown as ActivityRecorderService,
      ingredientsService as unknown as IngredientsService,
    );
    expect(loggerService.warn).toHaveBeenCalled();
  });
});
