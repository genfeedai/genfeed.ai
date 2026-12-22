import { XActivityWebhookController } from '@api/endpoints/webhooks/x-activity/webhooks.x-activity.controller';
import { XActivityWebhookService } from '@api/services/reply-bot/x-activity-webhook.service';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { describe, expect, it } from 'vitest';

function createController(config: Record<string, string>) {
  const logger = createMockLogger();
  const service = new XActivityWebhookService(
    asConfigService({ get: (key: string) => config[key] }),
    logger,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return new XActivityWebhookController(service, logger);
}

describe('X activity webhook challenge route', () => {
  const token = Buffer.from('fake challenge ?>~ token').toString('base64');

  it('answers the challenge X sends', () => {
    const controller = createController({
      X_WEBHOOK_CONSUMER_SECRET: 'consumer-secret',
    });

    expect(controller.handleCrc(token)).toEqual({
      response_token: expect.stringMatching(/^sha256=/),
    });
  });

  it('reports input that is not a challenge token as a bad request', () => {
    const controller = createController({
      X_WEBHOOK_CONSUMER_SECRET: 'consumer-secret',
    });

    expect(() => controller.handleCrc('{"for_user_id":"1"}')).toThrow(
      BadRequestException,
    );
  });

  it('reports a missing consumer secret as unavailable', () => {
    const controller = createController({});

    expect(() => controller.handleCrc(token)).toThrow(
      ServiceUnavailableException,
    );
  });
});
