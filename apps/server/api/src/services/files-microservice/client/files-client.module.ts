import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { FilesPresignedRefreshService } from '@api/services/files-microservice/client/files-presigned-refresh.service';
import { FilesSpeechLengthService } from '@api/services/files-microservice/client/files-speech-length.service';
import { ConfigModule } from '@libs/config/config.module';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

@Module({
  exports: [
    FilesClientService,
    FilesPresignedRefreshService,
    FilesSpeechLengthService,
  ],
  imports: [
    ConfigModule,
    HttpModule.register({
      maxRedirects: 5,
      timeout: 30000,
    }),
  ],
  providers: [
    FilesClientService,
    FilesPresignedRefreshService,
    FilesSpeechLengthService,
  ],
})
export class FilesClientModule {}
