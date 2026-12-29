import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { Module } from '@nestjs/common';
import { CronUnfinishedTextRunsService } from '@workers/crons/activities/cron.unfinished-text-runs.service';

@Module({
  exports: [CronUnfinishedTextRunsService],
  imports: [ActivityRecordingModule],
  providers: [CronUnfinishedTextRunsService],
})
export class CronUnfinishedTextRunsModule {}
