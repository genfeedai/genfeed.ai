import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { DraftsReadyNotificationService } from '@api/services/notifications/drafts-ready/drafts-ready-notification.service';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [DraftsReadyNotificationService],
  imports: [ActivityRecordingModule, LoggerModule],
  providers: [DraftsReadyNotificationService],
})
export class DraftsReadyNotificationModule {}
