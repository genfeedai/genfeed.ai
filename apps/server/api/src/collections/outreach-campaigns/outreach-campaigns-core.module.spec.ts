import { OutreachCampaignsCoreModule } from '@api/collections/outreach-campaigns/outreach-campaigns-core.module';
import { OutreachCampaignsService } from '@api/collections/outreach-campaigns/services/outreach-campaigns.service';
import { OutreachDispatcherService } from '@api/collections/outreach-campaigns/services/outreach-dispatcher.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { RedisService } from '@libs/redis/redis.service';
import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';

@Global()
@Module({
  exports: [LoggerService, RedisService],
  providers: [
    { provide: LoggerService, useValue: createMockLogger() },
    { provide: RedisService, useValue: {} },
  ],
})
class GlobalFixtureModule {}

describe('Outreach campaigns core dependency injection', () => {
  it('gives campaigns what makes sure they are sent', async () => {
    const module = await Test.createTestingModule({
      imports: [GlobalFixtureModule, OutreachCampaignsCoreModule],
    })
      .overrideProvider(ConfigService)
      .useValue({ get: () => undefined })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();
    expect(module.get(OutreachCampaignsService)).toBeInstanceOf(
      OutreachCampaignsService,
    );
    expect(module.get(OutreachDispatcherService)).toBeInstanceOf(
      OutreachDispatcherService,
    );
    await module.close();
  });
});
