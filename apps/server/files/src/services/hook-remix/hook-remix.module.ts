import { FFmpegModule } from '@files/services/ffmpeg/ffmpeg.module';
import { HookRemixService } from '@files/services/hook-remix/hook-remix.service';
import { S3Module } from '@files/services/s3/s3.module';
import { UploadModule } from '@files/services/upload/upload.module';
import { YtDlpModule } from '@files/services/ytdlp/ytdlp.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [HookRemixService],
  imports: [FFmpegModule, S3Module, UploadModule, YtDlpModule],
  providers: [HookRemixService],
})
export class HookRemixModule {}
