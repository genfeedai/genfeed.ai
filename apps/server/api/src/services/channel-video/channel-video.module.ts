import { ChannelVideoService } from '@api/services/channel-video/channel-video.service';
import { FileQueueModule } from '@api/services/files-microservice/queue/file-queue.module';
import { MediaReadinessModule } from '@api/services/media-readiness/media-readiness.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

/** Copies of a video that fit one channel's limits (#13626). */
@Module({
  exports: [ChannelVideoService],
  imports: [FileQueueModule, LoggerModule, MediaReadinessModule],
  providers: [ChannelVideoService],
})
export class ChannelVideoModule {}
