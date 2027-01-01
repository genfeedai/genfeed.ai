import { ConfigModule } from '@files/config/config.module';
import { EditorRenderJobsController } from '@files/controllers/editor-render-jobs.controller';
import { FilesController } from '@files/controllers/files.controller';
import { FilesAudioOverlayController } from '@files/controllers/files-audio-overlay.controller';
import { FilesImageProcessController } from '@files/controllers/files-image-process.controller';
import { FilesMetadataController } from '@files/controllers/files-metadata.controller';
import { FilesPerceptionController } from '@files/controllers/files-perception.controller';
import { FilesPresignedRefreshController } from '@files/controllers/files-presigned-refresh.controller';
import { FilesProcessingController } from '@files/controllers/files-processing.controller';
import { FilesStorageController } from '@files/controllers/files-storage.controller';
import { FilesTrendPlaybackController } from '@files/controllers/files-trend-playback.controller';
import { FilesVideoComposeController } from '@files/controllers/files-video-compose.controller';
import { FilesVideoQaController } from '@files/controllers/files-video-qa.controller';
import { FilesVideoTileController } from '@files/controllers/files-video-tile.controller';
import { FilesWatermarkExportController } from '@files/controllers/files-watermark-export.controller';
import { CronModule } from '@files/cron/cron.module';
import { QueuesModule } from '@files/queues/queues.module';
import { ImageProcessService } from '@files/services/image-process/image-process.service';
import { ServicesModule } from '@files/services/services.module';
import { VideoTileModule } from '@files/services/video-tile/video-tile.module';
import { WatermarkExportModule } from '@files/services/watermark-export/watermark-export.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [
    EditorRenderJobsController,
    FilesController,
    FilesImageProcessController,
    FilesMetadataController,
    FilesPerceptionController,
    FilesAudioOverlayController,
    FilesProcessingController,
    FilesVideoComposeController,
    FilesVideoQaController,
    FilesStorageController,
    FilesPresignedRefreshController,
    FilesTrendPlaybackController,
    // Its only route (`files/watermark-export`) is a static segment that
    // cannot be shadowed by any wildcard/param route above (e.g.
    // FilesStorageController's `download/:type/*key`), so it is safe to
    // register last rather than disturbing the audio-overlay/processing order.
    FilesVideoTileController,
    FilesWatermarkExportController,
  ],
  imports: [
    ConfigModule,
    VideoTileModule,
    WatermarkExportModule,
    QueuesModule,
    ServicesModule,
    CronModule,
  ],
  providers: [ImageProcessService],
})
export class ControllersModule {}
