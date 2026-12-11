vi.hoisted(() => {
  vi.stubEnv('NODE_ENV', 'test');
  process.env.PORT ??= '3010';
  process.env.DATABASE_URL ??= 'postgresql://user:pass@localhost:5432/genfeed';
  process.env.REDIS_URL ??= 'redis://localhost:6379';
  process.env.SENTRY_ENVIRONMENT ??= 'test';
  process.env.SENTRY_DSN ??= 'https://test@sentry.io/test';
});

import { AppModule } from '@api/app.module';
import { QueuesModule } from '@api/queues/core/queues.module';
import { VideoProviderPollQueueService } from '@api/queues/video-provider-poll/video-provider-poll-queue.service';
import { Injectable, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

@Injectable()
class AcceptedVideoConsumer {
  constructor(readonly polling: VideoProviderPollQueueService) {}
}

@Module({ imports: [QueuesModule], providers: [AcceptedVideoConsumer] })
class AcceptedVideoConsumerModule {}

@Module({ imports: [AppModule, AcceptedVideoConsumerModule] })
class AcceptedVideoTestRoot {}

describe('QueuesModule accepted video handoff', () => {
  it('lets an importing module resolve the API producer for accepted video requests', async () => {
    const app = await NestFactory.createApplicationContext(
      AcceptedVideoTestRoot,
      {
        abortOnError: false,
        logger: false,
        preview: true,
      },
    );
    try {
      expect(app.get(AcceptedVideoConsumer)).toBeDefined();
      expect(
        app
          .select(QueuesModule)
          .get(VideoProviderPollQueueService, { strict: true }),
      ).toBeDefined();
    } finally {
      await app.close();
    }
  }, 60_000);
});
