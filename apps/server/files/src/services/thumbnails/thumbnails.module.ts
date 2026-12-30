import { FFmpegModule } from '@files/services/ffmpeg/ffmpeg.module';
import { S3Module } from '@files/services/s3/s3.module';
import { VideoThumbnailService } from '@files/services/thumbnails/video-thumbnail.service';
import { UploadModule } from '@files/services/upload/upload.module';
import { WatermarkExportModule } from '@files/services/watermark-export/watermark-export.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [VideoThumbnailService],
  imports: [FFmpegModule, S3Module, UploadModule, WatermarkExportModule],
  providers: [VideoThumbnailService],
})
export class ThumbnailsModule {}
