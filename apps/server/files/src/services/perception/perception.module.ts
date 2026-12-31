import { FFmpegModule } from '@files/services/ffmpeg/ffmpeg.module';
import { MediaPerceptionArtefactsService } from '@files/services/perception/media-perception-artefacts.service';
import { TesseractOcrService } from '@files/services/perception/tesseract-ocr.service';
import { S3Module } from '@files/services/s3/s3.module';
import { UploadModule } from '@files/services/upload/upload.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [MediaPerceptionArtefactsService],
  imports: [FFmpegModule, LoggerModule, S3Module, UploadModule],
  providers: [MediaPerceptionArtefactsService, TesseractOcrService],
})
export class PerceptionModule {}
