import { ConfigService } from '@files/config/config.service';
import { CronModule } from '@files/cron/cron.module';
import { ScratchSweepService } from '@files/cron/scratch-sweep.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';

@Global()
@Module({
  exports: [LoggerService],
  providers: [{ provide: LoggerService, useValue: createMockLogger() }],
})
class LoggerStubModule {}

describe('CronModule', () => {
  it('starts the scratch sweep with the module', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const module = await Test.createTestingModule({
        imports: [LoggerStubModule, CronModule],
      })
        .overrideProvider(ConfigService)
        .useValue({ get: () => undefined })
        .compile();
      await module.init();

      expect(module.get(ScratchSweepService)).toBeInstanceOf(
        ScratchSweepService,
      );
      expect(vi.getTimerCount()).toBe(1);

      await module.close();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
