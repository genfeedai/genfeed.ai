import { OutlierLibraryController } from '@api/collections/outlier-library/controllers/outlier-library.controller';
import { OutlierCreatorReaderService } from '@api/collections/outlier-library/readers/outlier-creator-reader.service';
import { OutlierAnalysisBudgetService } from '@api/collections/outlier-library/services/outlier-analysis-budget.service';
import { OutlierBrandNicheService } from '@api/collections/outlier-library/services/outlier-brand-niche.service';
import { OutlierCreatorAvatarService } from '@api/collections/outlier-library/services/outlier-creator-avatar.service';
import { OutlierCreatorNicheService } from '@api/collections/outlier-library/services/outlier-creator-niche.service';
import { OutlierCreatorSeedService } from '@api/collections/outlier-library/services/outlier-creator-seed.service';
import { OutlierLibraryService } from '@api/collections/outlier-library/services/outlier-library.service';
import { OutlierReadClaimService } from '@api/collections/outlier-library/services/outlier-read-claim.service';
import { OutlierVideoAnalysisService } from '@api/collections/outlier-library/services/outlier-video-analysis.service';
import { OutlierWeeklyReadService } from '@api/collections/outlier-library/services/outlier-weekly-read.service';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { LlmDispatcherModule } from '@api/services/integrations/llm/llm-dispatcher.module';
import { SourceCollectorModule } from '@api/services/source-collector/source-collector.module';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [OutlierLibraryController],
  exports: [
    OutlierCreatorSeedService,
    OutlierLibraryService,
    OutlierWeeklyReadService,
  ],
  imports: [
    FilesClientModule,
    LlmDispatcherModule,
    LoggerModule,
    PlatformSettingsModule,
    PrismaModule,
    SourceCollectorModule,
  ],
  providers: [
    OutlierAnalysisBudgetService,
    OutlierBrandNicheService,
    OutlierCreatorAvatarService,
    OutlierCreatorNicheService,
    OutlierCreatorReaderService,
    OutlierCreatorSeedService,
    OutlierLibraryService,
    OutlierReadClaimService,
    OutlierVideoAnalysisService,
    OutlierWeeklyReadService,
  ],
})
export class OutlierLibraryModule {}
