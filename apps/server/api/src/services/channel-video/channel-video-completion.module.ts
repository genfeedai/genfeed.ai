import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { MetadataModule } from '@api/collections/metadata/metadata.module';
import { PostLifecycleModule } from '@api/collections/posts/post-lifecycle.module';
import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { ChannelVideoCompletionService } from '@api/services/channel-video/channel-video-completion.service';
import { MediaReadinessModule } from '@api/services/media-readiness/media-readiness.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

/** Settles channel copies when their encode ends (#13626). */
@Module({
  exports: [ChannelVideoCompletionService],
  imports: [
    ActivityRecordingModule,
    IngredientsModule,
    LoggerModule,
    MediaReadinessModule,
    MetadataModule,
    PostLifecycleModule,
  ],
  providers: [ChannelVideoCompletionService],
})
export class ChannelVideoCompletionModule {}
