import { AdCreativeMappingsService } from '@api/collections/ad-creative-mappings/services/ad-creative-mappings.service';
import { AdPerformanceService } from '@api/collections/ad-performance/services/ad-performance.service';
import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { SERVER_TOKENS } from '@api/server.dependencies';
import { MetaAdsService } from '@api/services/integrations/meta-ads/services/meta-ads.service';
import { LoggerModule } from '@libs/logger/logger.module';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaModule } from '@libs/prisma/prisma.module';
import { PrismaService } from '@libs/prisma/prisma.service';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

const ADS_SERVICES = [
  AdCreativeMappingsService,
  AdPerformanceService,
  MetaAdsService,
] as const;

@Module({
  exports: [...ADS_SERVICES],
  imports: [
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
    LoggerModule,
    PrismaModule,
  ],
  providers: [
    ...ADS_SERVICES,
    { provide: SERVER_TOKENS.logger, useExisting: LoggerService },
    { provide: SERVER_TOKENS.prisma, useExisting: PrismaService },
  ],
})
export class AdsServicesModule {}
