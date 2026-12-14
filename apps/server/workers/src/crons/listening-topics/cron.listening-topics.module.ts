import { ListeningTopicsModule } from '@api/collections/listening-topics/listening-topics.module';
import { Module } from '@nestjs/common';
import { CronListeningTopicsService } from '@workers/crons/listening-topics/cron.listening-topics.service';

@Module({
  exports: [CronListeningTopicsService],
  imports: [ListeningTopicsModule],
  providers: [CronListeningTopicsService],
})
export class CronListeningTopicsModule {}
