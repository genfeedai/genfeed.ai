import { ConfigModule } from '@files/config/config.module';
import { ConfigService } from '@files/config/config.service';
import { LocalObjectStorageService } from '@files/services/s3/local-object-storage.service';
import { S3Service } from '@files/services/s3/s3.service';
import { isSelfHostedDeployment } from '@genfeedai/config';
import { Module } from '@nestjs/common';

/** Where jobs read and write stored files: S3, or a self-hosted install's disk. */
@Module({
  exports: [S3Service],
  imports: [ConfigModule],
  providers: [
    {
      inject: [ConfigService],
      provide: S3Service,
      useFactory: (configService: ConfigService) =>
        isSelfHostedDeployment()
          ? new LocalObjectStorageService(configService)
          : new S3Service(configService),
    },
  ],
})
export class S3Module {}
