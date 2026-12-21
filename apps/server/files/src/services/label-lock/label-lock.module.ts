import { FFmpegModule } from '@files/services/ffmpeg/ffmpeg.module';
import { LabelLockService } from '@files/services/label-lock/label-lock.service';
import { Module } from '@nestjs/common';

@Module({
  exports: [LabelLockService],
  imports: [FFmpegModule],
  providers: [LabelLockService],
})
export class LabelLockModule {}
