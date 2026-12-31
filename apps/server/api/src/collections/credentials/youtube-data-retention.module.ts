import { YoutubeDataRetentionService } from '@api/collections/credentials/services/youtube-data-retention.service';
import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [YoutubeDataRetentionService],
  imports: [
    ActivityRecordingModule,
    FilesClientModule,
    LoggerModule,
    PrismaModule,
  ],
  providers: [YoutubeDataRetentionService],
})
export class YoutubeDataRetentionModule {}
