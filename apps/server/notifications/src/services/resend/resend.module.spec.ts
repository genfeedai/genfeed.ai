import {
  EMAIL_BATCH_CONTENT_TYPE,
  type IEmailBatchDeliveryRequest,
} from '@genfeedai/contracts/interfaces';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@notifications/config/config.service';
import { ResendModule } from '@notifications/services/resend/resend.module';
import { ResendService } from '@notifications/services/resend/resend.service';

describe('ResendModule', () => {
  it('accepts 100 personalized messages over 100 KB only with service authentication', async () => {
    const module = await Test.createTestingModule({ imports: [ResendModule] })
      .overrideProvider(ConfigService)
      .useValue({ get: () => 'internal-test-key', isDevelopment: false })
      .overrideProvider(ResendService)
      .useValue({
        sendEmailBatch: ({ messages }: IEmailBatchDeliveryRequest) => ({
          results: messages.map(({ to }) => ({ emailId: to })),
        }),
      })
      .compile();
    const app = module.createNestApplication();
    app.setGlobalPrefix('v1');
    try {
      await app.listen(0, '127.0.0.1');
      const url = new URL(
        '/v1/internal/email-deliveries/batch',
        await app.getUrl(),
      );
      const post = (count: number, key = 'internal-test-key') =>
        fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': EMAIL_BATCH_CONTENT_TYPE,
          },
          body: JSON.stringify({
            idempotencyKey: 'batch-1',
            messages: Array.from({ length: count }, (_, index) => ({
              html: 'x'.repeat(2048),
              subject: 'News',
              to: `${index}@example.test`,
            })),
          }),
        });
      expect((await post(1, 'wrong')).status).toBe(401);
      expect((await post(0)).status).toBe(400);
      expect((await post(101)).status).toBe(400);
      const response = await post(100);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        results: Array.from({ length: 100 }, (_, index) => ({
          emailId: `${index}@example.test`,
        })),
      });
    } finally {
      await app.close();
    }
  });
});
