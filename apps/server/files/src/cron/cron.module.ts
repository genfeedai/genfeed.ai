import { ConfigModule } from '@files/config/config.module';
import { ScratchSweepService } from '@files/cron/scratch-sweep.service';
import { TempFileCleanupCron } from '@files/cron/temp-file-cleanup.cron';
import { Module } from '@nestjs/common';

@Module({
  exports: [TempFileCleanupCron],
  imports: [ConfigModule],
  providers: [ScratchSweepService, TempFileCleanupCron],
})
export class CronModule {}
