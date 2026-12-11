import { PrismaService } from '@api/shared/modules/prisma/prisma.service';

vi.hoisted(() => {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('PORT', '3013');
  vi.stubEnv('DATABASE_URL', 'postgresql://user:pass@localhost:5432/genfeed');
});

import {
  BRAND_RELOCATION_QUEUE,
  DEFAULT_QUEUE,
  VIDEO_COMPLETION_QUEUE,
} from '@genfeedai/contracts/queue';
import { ConfigService as ApiConfigService } from '@libs/config/config.service';
import { getQueueToken } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@workers/config/config.service';
import { WorkersQueuesModule } from '@workers/queues/queues.module';
import type { Queue } from 'bullmq';
import Redis from 'ioredis';
import { describe, expect, it, vi } from 'vitest';

const TEST_CONFIG = {
  get: (key: string) =>
    key === 'REDIS_URL' ? 'redis://127.0.0.1:6399' : undefined,
  isProduction: false,
  isStaging: false,
};

@Global()
@Module({
  exports: [ApiConfigService, PrismaService],
  providers: [
    { provide: ApiConfigService, useValue: TEST_CONFIG },
    { provide: PrismaService, useValue: {} },
  ],
})
class TestApiConfigModule {}

describe('WorkersQueuesModule', () => {
  it('shares a single Redis client across registered queue producers, sets bounded defaultJobOptions, and closes cleanly on shutdown', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [TestApiConfigModule, WorkersQueuesModule],
    })
      .overrideProvider(ConfigService)
      .useValue(TEST_CONFIG)
      .compile();

    const defaultQueue = moduleRef.get<Queue>(getQueueToken(DEFAULT_QUEUE));
    const brandRelocationQueue = moduleRef.get<Queue>(
      getQueueToken(BRAND_RELOCATION_QUEUE),
    );
    const videoCompletionQueue = moduleRef.get<Queue>(
      getQueueToken(VIDEO_COMPLETION_QUEUE),
    );

    const sharedConnection = defaultQueue.opts.connection;
    expect(sharedConnection).toBeInstanceOf(Redis);
    expect(brandRelocationQueue.opts.connection).toBe(sharedConnection);
    expect(videoCompletionQueue.opts.connection).toBe(sharedConnection);

    expect(brandRelocationQueue.defaultJobOptions).toEqual({
      attempts: 3,
      backoff: { delay: 2000, type: 'exponential' },
      removeOnComplete: { age: 86_400, count: 1000 },
      removeOnFail: { age: 604_800, count: 1000 },
    });
    expect(videoCompletionQueue.defaultJobOptions).toEqual({
      attempts: 5,
      backoff: { delay: 2000, type: 'exponential' },
      removeOnComplete: { age: 60 * 60 },
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    });

    const disconnectSpy = vi.spyOn(sharedConnection as Redis, 'disconnect');

    await moduleRef.close();

    expect(disconnectSpy).toHaveBeenCalled();
  });
});
