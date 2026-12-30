import { FFmpegModule } from '@files/services/ffmpeg/ffmpeg.module';
import { S3Service } from '@files/services/s3/s3.service';
import { VideoThumbnailService } from '@files/services/thumbnails/video-thumbnail.service';
import { UploadModule } from '@files/services/upload/upload.module';
import { WatermarkExportModule } from '@files/services/watermark-export/watermark-export.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [VideoThumbnailService],
  imports: [FFmpegModule, UploadModule, WatermarkExportModule],
  providers: [VideoThumbnailService, S3Service],
})
export class ThumbnailsModule {}
