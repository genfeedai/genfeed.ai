import { PostLifecycleService, SERVER_TOKENS } from '@api/index';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Module } from '@nestjs/common';

@Module({
  exports: [PostLifecycleService],
  imports: [ActivityRecordingModule],
  providers: [
    PostLifecycleService,
    {
      provide: SERVER_TOKENS.activityRecorder,
      useExisting: ActivityRecorderService,
    },
    { provide: SERVER_TOKENS.logger, useExisting: LoggerService },
    { provide: SERVER_TOKENS.prisma, useExisting: PrismaService },
  ],
})
export class PostLifecycleModule {}
