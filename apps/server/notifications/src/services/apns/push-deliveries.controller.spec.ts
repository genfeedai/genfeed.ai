import { LoggerService } from '@libs/logger/logger.service';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigService } from '@notifications/config/config.service';
import {
  ApnsService,
  ApnsUnavailableError,
} from '@notifications/services/apns/apns.service';
import { PushDeliveriesController } from '@notifications/services/apns/push-deliveries.controller';

describe('PushDeliveriesController', () => {
  let controller: PushDeliveriesController;
  let apnsService: { sendPushMessages: ReturnType<typeof vi.fn> };

  const payload = {
    messages: [{ body: 'Body', title: 'Drafts ready', to: 'aa01' }],
  };

  beforeEach(async () => {
    apnsService = { sendPushMessages: vi.fn() };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PushDeliveriesController],
      providers: [
        {
          provide: ConfigService,
          useValue: { get: vi.fn(), isDevelopment: false },
        },
        { provide: LoggerService, useValue: { warn: vi.fn() } },
        { provide: ApnsService, useValue: apnsService },
      ],
    }).compile();

    controller = module.get(PushDeliveriesController);
  });

  it('returns the delivery summary', async () => {
    const summary = {
      deliveredCount: 1,
      invalidTokens: [],
      isConfigured: true,
      messageIds: ['id-1'],
    };
    apnsService.sendPushMessages.mockResolvedValue(summary);
    await expect(controller.deliver(payload)).resolves.toEqual(summary);
  });

  it('answers 503 with retryable true when Apple is unavailable', async () => {
    apnsService.sendPushMessages.mockRejectedValue(
      new ApnsUnavailableError(429),
    );
    await expect(controller.deliver(payload)).rejects.toMatchObject({
      response: {
        message: 'Push delivery is temporarily unavailable',
        retryable: true,
      },
      status: 503,
    });
  });
});
