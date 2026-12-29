import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { BrandPublishPolicyModule } from '@api/services/brand-publish-policy/brand-publish-policy.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { PostCheckService } from '@api/services/post-check/post-check.service';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [PostCheckService],
  imports: [
    ActivityRecordingModule,
    BrandPublishPolicyModule,
    FilesClientModule,
    LoggerModule,
    PrismaModule,
  ],
  providers: [PostCheckService],
})
export class PostCheckModule {}
