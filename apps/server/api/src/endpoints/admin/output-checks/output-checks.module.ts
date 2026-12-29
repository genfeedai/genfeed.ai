import { MembersModule } from '@api/collections/members/members.module';
import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { OutputChecksController } from '@api/endpoints/admin/output-checks/output-checks.controller';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { ContentHarnessModule } from '@api/services/harness/harness.module';
import { LlmDispatcherModule } from '@api/services/integrations/llm/llm-dispatcher.module';
import { MediaVendorCostModule } from '@api/services/media-vendor-cost/media-vendor-cost.module';
import { FileCheckService } from '@api/services/output-check/file-check.service';
import { ScriptCheckService } from '@api/services/output-check/script-check.service';
import { WhisperModule } from '@api/services/whisper/whisper.module';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

/** Provides the checks and exports none: only this controller can start one. */
@Module({
  controllers: [OutputChecksController],
  imports: [
    ContentHarnessModule,
    FilesClientModule,
    LlmDispatcherModule,
    LoggerModule,
    MediaVendorCostModule,
    MembersModule,
    PrismaModule,
    WhisperModule,
  ],
  providers: [
    FileCheckService,
    IpWhitelistGuard,
    ScriptCheckService,
    SuperAdminGuard,
  ],
})
export class AdminOutputChecksModule {}
