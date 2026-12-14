import { LoggerService } from '@libs/logger/logger.service';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigService } from '@notifications/config/config.service';
import {
  ExpoPushDeliveryError,
  ExpoPushService,
} from '@notifications/services/expo-push/expo-push.service';
import { PushDeliveriesController } from '@notifications/services/expo-push/push-deliveries.controller';

describe('PushDeliveriesController', () => {
  let controller: PushDeliveriesController;
  let expoPushService: { sendPushMessages: ReturnType<typeof vi.fn> };

  const payload = {
    idempotencyKey: 'drafts-ready/user_1/push',
    messages: [
      {
        body: 'Drafts are ready for review.',
        data: { topic: 'publishing.drafts_ready' },
        title: 'Drafts ready',
        to: 'ExponentPushToken[device-1]',
      },
    ],
  };

  beforeEach(async () => {
    expoPushService = { sendPushMessages: vi.fn() };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PushDeliveriesController],
      providers: [
        {
          provide: ConfigService,
          useValue: { get: vi.fn(), isDevelopment: false },
        },
        { provide: LoggerService, useValue: { warn: vi.fn() } },
        { provide: ExpoPushService, useValue: expoPushService },
      ],
    }).compile();

    controller = module.get(PushDeliveriesController);
  });

  it('returns delivery summary from ExpoPushService', async () => {
    expoPushService.sendPushMessages.mockResolvedValue({
      deliveredCount: 1,
      invalidTokens: [],
      ticketIds: ['ticket-1'],
    });

    await expect(controller.deliver(payload)).resolves.toEqual({
      deliveredCount: 1,
      invalidTokens: [],
      ticketIds: ['ticket-1'],
    });
    expect(expoPushService.sendPushMessages).toHaveBeenCalledWith(payload);
  });

  it('maps retryable push failures to 503 with retryable true', async () => {
    expoPushService.sendPushMessages.mockRejectedValue(
      new ExpoPushDeliveryError('rate limited', true, 429),
    );

    await expect(controller.deliver(payload)).rejects.toMatchObject({
      response: {
        message: 'Push delivery is temporarily unavailable',
        retryable: true,
      },
      status: 503,
    });
  });

  it('maps non-retryable push failures to 422 with retryable false', async () => {
    expoPushService.sendPushMessages.mockRejectedValue(
      new ExpoPushDeliveryError('invalid payload', false, 400),
    );

    await expect(controller.deliver(payload)).rejects.toMatchObject({
      response: {
        message: 'Push provider rejected delivery',
        retryable: false,
      },
      status: 422,
    });
  });
});
