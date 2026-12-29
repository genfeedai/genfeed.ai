import { XActivitySubscriptionService } from '@api/services/reply-bot/x-activity-subscription.service';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { describe, expect, it } from 'vitest';

describe('XActivitySubscriptionService', () => {
  it('builds the webhook address from the public API address the deployment sets', () => {
    const service = new XActivitySubscriptionService(
      asConfigService({
        apiUrl: 'https://api.genfeed.ai',
        get: () => undefined,
      }),
      createMockLogger(),
    );

    expect(service.getWebhookUrl()).toBe(
      'https://api.genfeed.ai/v1/webhooks/x-activity',
    );
  });
});
