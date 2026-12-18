import { ClipperProjectsCoreModule } from '@api/collections/clipper-projects/clipper-projects-core.module';
import { EditorProjectsModule } from '@api/collections/editor-projects/editor-projects.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { MetadataModule } from '@api/collections/metadata/metadata.module';
import { ChannelVideoCompletionModule } from '@api/services/channel-video/channel-video-completion.module';
import { FileQueueModule } from '@api/services/files-microservice/queue/file-queue.module';
import { NotificationsPublisherModule } from '@api/services/notifications/publisher/notifications-publisher.module';
import { VideoCompletionService } from '@api/services/video-completion/video-completion.service';
import { WebhookClientModule } from '@api/services/webhook-client/webhook-client.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [VideoCompletionService],
  imports: [
    ChannelVideoCompletionModule,
    ClipperProjectsCoreModule,
    EditorProjectsModule,
    FileQueueModule,
    IngredientsModule,
    MetadataModule,
    NotificationsPublisherModule,
    WebhookClientModule,
  ],
  providers: [VideoCompletionService],
})
export class VideoCompletionCoreModule {}
