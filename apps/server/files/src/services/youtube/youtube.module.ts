import { ConfigModule } from '@files/config/config.module';
import { S3Module } from '@files/services/s3/s3.module';
import { YoutubeService } from '@files/services/youtube/youtube.service';
import { Module } from '@nestjs/common';

@Module({
  exports: [YoutubeService],
  imports: [ConfigModule, S3Module],
  providers: [YoutubeService],
})
export class YoutubeModule {}
