import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { TrashPurgeService } from '@api/services/trash-purge/trash-purge.service';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [TrashPurgeService],
  imports: [FilesClientModule, LoggerModule],
  providers: [TrashPurgeService],
})
export class TrashPurgeModule {}
