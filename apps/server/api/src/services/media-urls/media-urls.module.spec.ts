import { CacheService } from '@api/services/cache/cache.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { MediaDeliveryResponseInterceptor } from '@api/services/media-urls/media-delivery-response.interceptor';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { MEDIA_DELIVERY_QUEUE } from '@genfeedai/contracts/queue';
import { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { getQueueToken } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';

@Global()
@Module({
  exports: [CacheService, LoggerService],
  providers: [
    { provide: CacheService, useValue: {} },
    { provide: LoggerService, useValue: createMockLogger() },
  ],
})
class MediaUrlsFixtureModule {}

describe('MediaUrlsModule', () => {
  it('provides everything the response interceptor needs', async () => {
    const module = await Test.createTestingModule({
      imports: [PrismaModule, MediaUrlsFixtureModule, MediaUrlsModule],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(ConfigService)
      .useValue({ mediaUrlConfig: { cdnUrl: 'https://media.test' } })
      .overrideProvider(FilesClientService)
      .useValue({})
      .overrideProvider(getQueueToken(MEDIA_DELIVERY_QUEUE))
      .useValue({})
      .compile();

    expect(module.get(MediaDeliveryResponseInterceptor)).toBeInstanceOf(
      MediaDeliveryResponseInterceptor,
    );
  });
});
