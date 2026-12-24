import { ConfigModule } from '@files/config/config.module';
import { AudioOverlayService } from '@files/services/audio-overlay/audio-overlay.service';
import { SpeechAssemblyService } from '@files/services/audio-overlay/speech-assembly.service';
import { ChannelVideoJobService } from '@files/services/channel-video/channel-video-job.service';
import { ClipperReferenceFramesModule } from '@files/services/clipper-reference-frames/clipper-reference-frames.module';
import { FFmpegModule } from '@files/services/ffmpeg/ffmpeg.module';
import { FilesModule } from '@files/services/files/files.module';
import { HookRemixModule } from '@files/services/hook-remix/hook-remix.module';
import { JobLifecyclePublisherService } from '@files/services/job-lifecycle-publisher.service';
import { LabelLockModule } from '@files/services/label-lock/label-lock.module';
import { OrbitBlockoutService } from '@files/services/orbit-blockout/orbit-blockout.service';
import { PerceptionModule } from '@files/services/perception/perception.module';
import { RemotionRenderCancellationService } from '@files/services/remotion/remotion-render-cancellation.service';
import { RemotionRenderJobService } from '@files/services/remotion/remotion-render-job.service';
import { RemotionRendererService } from '@files/services/remotion/remotion-renderer.service';
import { S3Service } from '@files/services/s3/s3.service';
import { ThumbnailsModule } from '@files/services/thumbnails/thumbnails.module';
import { TrendPlaybackModule } from '@files/services/trend-playback/trend-playback.module';
import { UploadModule } from '@files/services/upload/upload.module';
import { VideoCompletionPublisherService } from '@files/services/video-completion/video-completion-publisher.service';
import { VideoComposeService } from '@files/services/video-compose/video-compose.service';
import { VideoMergeJobService } from '@files/services/video-merge/video-merge-job.service';
import { WebSocketService } from '@files/services/websocket/websocket.service';
import { YtDlpModule } from '@files/services/ytdlp/ytdlp.module';
import {
  FILE_QUEUE_NAMES as QUEUE_NAMES,
  VIDEO_COMPLETION_QUEUE,
} from '@genfeedai/contracts/queue';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

@Module({
  exports: [
    AudioOverlayService,
    VideoComposeService,
    SpeechAssemblyService,
    ChannelVideoJobService,
    ClipperReferenceFramesModule,
    FFmpegModule,
    FilesModule,
    HookRemixModule,
    JobLifecyclePublisherService,
    LabelLockModule,
    PerceptionModule,
    RemotionRenderCancellationService,
    RemotionRenderJobService,
    RemotionRendererService,
    S3Service,
    ThumbnailsModule,
    TrendPlaybackModule,
    UploadModule,
    VideoCompletionPublisherService,
    VideoMergeJobService,
    WebSocketService,
    YtDlpModule,
  ],
  imports: [
    ClipperReferenceFramesModule,
    ConfigModule,
    FFmpegModule,
    FilesModule,
    HookRemixModule,
    LabelLockModule,
    PerceptionModule,
    ThumbnailsModule,
    TrendPlaybackModule,
    UploadModule,
    YtDlpModule,
    BullModule.registerQueue(
      { name: QUEUE_NAMES.EDITOR_RENDER },
      { name: QUEUE_NAMES.VIDEO_PROCESSING },
      { name: QUEUE_NAMES.IMAGE_PROCESSING },
      { name: QUEUE_NAMES.FILE_PROCESSING },
      { name: VIDEO_COMPLETION_QUEUE },
    ),
  ],
  providers: [
    AudioOverlayService,
    ChannelVideoJobService,
    OrbitBlockoutService,
    VideoComposeService,
    SpeechAssemblyService,
    S3Service,
    VideoCompletionPublisherService,
    VideoMergeJobService,
    WebSocketService,
    JobLifecyclePublisherService,
    RemotionRenderCancellationService,
    RemotionRenderJobService,
    RemotionRendererService,
  ],
})
export class ServicesModule {}
