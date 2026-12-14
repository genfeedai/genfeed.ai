import { NewsRadarController } from '@api/collections/news-radar/controllers/news-radar.controller';
import { NewsRadarService } from '@api/collections/news-radar/services/news-radar.service';
import { TrendsModule } from '@api/collections/trends/trends.module';
import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { CacheModule } from '@api/services/cache/cache.module';
import { NewsModule } from '@api/services/integrations/news/news.module';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [NewsRadarController],
  exports: [NewsRadarService],
  imports: [
    CacheModule,
    LoggerModule,
    NewsModule,
    OrganizationModuleAccessModule,
    PrismaModule,
    TrendsModule,
  ],
  providers: [NewsRadarService],
})
export class NewsRadarModule {}
